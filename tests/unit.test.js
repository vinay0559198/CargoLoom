import test from 'node:test'
import assert from 'node:assert/strict'
import { fallback, subjectIntent } from '../server/ai.js'
test('explicit shipment status request overrides a generic follow-up label', () => {
  const subject = 'Urgent shipment status request – ML-10001'
  assert.deepEqual(subjectIntent(subject, { category: 'Customer Follow-up', urgency: 'High' }), {
    category: 'Shipment Status',
    urgency: 'Urgent',
  })
  assert.equal(fallback({ subject, body: 'Please advise of any delays.' }).category, 'Shipment Status')
  assert.equal(
    fallback({ subject: 'Latest ETA', body: 'When is the arrival?' }).category,
    'Shipment Status',
  )
})
import { normalizeQuote } from '../server/milog.js'
import { shipment, authorize } from '../server/actions.js'
test('reference and classification when model is offline', () => {
  const email = fallback({ subject: 'Urgent delay', body: 'What is the ETA of ML-40817?' })
  assert.equal(email.category, 'Delay')
  assert.equal(email.reference, 'ML-40817')
  assert.equal(email.urgency, 'Urgent')
})
test('quote field mapping', () => {
  assert.deepEqual(
    normalizeQuote({
      id: 18,
      name: 'Test',
      email: 'A@B.example',
      from_country: 'NL',
      to_country: 'KZ',
      shipment_type: 'auto',
    }),
    ['18', '', 'Test', 'a@b.example', 'NL', 'KZ', '', 'auto', ''],
  )
})
test('operator cannot approve or deliver', () => {
  for (const action of ['send', 'approve', 'reject', 'link'])
    assert.throws(() => authorize(action, { role: 'Operator' }))
})
test('invalid dates and addresses rejected', () => {
  assert.equal(shipment.safeParse({ reference: 'AAA', email: 'x', eta: '2026-02-30' }).success, false)
})
import { eligible, toQuote, createOrFind } from '../server/milog-write.js'
const route = {
  origin: 'Chennai',
  destination: 'Dubai',
  mode: 'Ocean',
  from: 'IN',
  to: 'AE',
  test: true,
}
const data = {
  ...route,
  reference: 'ML-10001',
  customer: 'Example Exports',
  email: 'client@demo.example',
  sender: 'client@demo.example',
  direction: 'IN',
  source: 'Gmail',
  subject: 'Test ML-10001',
  body: 'private content',
}
test('outbound MiLog writes are limited to matched Gmail and the configured route', () => {
  assert(eligible(data, route))
  for (const delta of [
    { source: 'Manual' },
    { email: 'wrong@example.com' },
    { subject: 'unrelated' },
    { subject: 'Re: ML-100010' },
    { subject: 'Re: PRE-ML-10001' },
    { origin: 'Rome' },
    { mode: 'Rail' },
    { direction: 'OUT' },
  ]) {
    assert(!eligible({ ...data, ...delta }, route))
  }
  assert.throws(() => authorize('milogCreate', { role: 'Operator' }))
  const payload = toQuote(data, route)
  assert(!JSON.stringify(payload).includes('private content'))
  assert.match(payload.name, /TEST.*ML-10001/)
})
test('one MiLog create and no duplicate for a second event', async () => {
  const body = toQuote(data, route),
    rows = []
  let calls = 0
  const post = async (url, options) => {
    calls++
    assert.equal(url, 'https://portal.milog.org/api/quotes')
    assert.equal(options.method, 'POST')
    rows.push({ id: 44, ...JSON.parse(options.body) })
    return Response.json({ id: 44 })
  }
  for (let i = 0; i < 2; i++) {
    const r = await createOrFind(data, body, async () => rows, post, 'fake')
    assert.equal(r.external_id, '44')
  }
  assert.equal(calls, 1)
})
test('an API receipt alone does not claim that the quote is in the register', async () => {
  const received = await createOrFind(
    data,
    toQuote(data, route),
    async () => [],
    async () => Response.json({ id: 'reference-123' }),
    'fake',
  )
  assert.deepEqual(received, {
    state: 'LINKED',
    external_id: 'reference-123',
    detail: 'Submitted to MiLog',
  })
})
test('lost POST response resolves from the register or requires review without resending', async () => {
  for (const saved of [false, true]) {
    const body = toQuote(data, route)
    let rows = [],
      calls = 0
    const result = await createOrFind(
      data,
      body,
      async () => rows,
      async () => {
        calls++
        if (saved) rows = [{ id: 23, ...body }]
        throw Error('timeout')
      },
      'fake',
    )
    assert.equal(calls, 1)
    assert.equal(result.state, saved ? 'LINKED' : 'CHECK_REQUIRED')
  }
})
test('MiLog unavailable before submission prevents a blind write', async () => {
  const r = await createOrFind(
    data,
    toQuote(data, route),
    async () => {
      throw Error('read failed')
    },
    () => assert.fail('no write'),
    'fake',
  )
  assert.equal(r.state, 'REJECTED')
})

import {
  gmailConfig,
  automaticStatus,
  checkApproval,
  composeReply,
  eligibleGmail,
} from '../server/gmail.js'
import { asksForStatus, statusText } from '../server/status.js'
import { formats } from '../server/actions.js'
import { workspace } from '../server/db.js'
const env = {
  ENABLE_GMAIL_SEND: 'true',
  GMAIL_FROM: 'operations@demo.test',
  GMAIL_TEST_RECIPIENT: 'tester@demo.test',
  GMAIL_TEST_REFERENCE: 'ML-10001',
  GMAIL_AUTO_STATUS_AFTER: '2026-06-01T00:00:00Z',
}
const cfg = gmailConfig(env)
const msg = {
  ...data,
  source: 'Gmail',
  direction: 'IN',
  sender: cfg.to,
  customer_email: cfg.to,
  message_id: 'gmail-1234567890abcdef',
  subject: 'Re: ML-10001',
  inbound_body: 'Where is my shipment?',
  received_at: '2026-06-02T09:00:00Z',
  version: 1,
  status: 'APPROVED',
  shipment_status: 'In transit',
  body: 'The approved text.',
  approved_body: 'The approved text.',
}
const send = { version: 1, recipient: cfg.to, confirm: true }
const original = {
  id: '1234567890abcdef',
  threadId: '1234567890abcded',
  from: [{ address: cfg.to }],
  headers: {
    'message-id': 'Message-ID: <abc@demo.test>',
    from: 'From: Customer <tester@demo.test>',
    'delivered-to': 'Delivered-To: operations@demo.test',
    'reply-to': 'Reply-To: other@demo.test',
    cc: 'Cc: copy@demo.test',
  },
}
test('Gmail requires a live opt-in, matching customer and a user confirmation', () => {
  assert.equal(gmailConfig({}), null)
  assert.equal(
    workspace(true, () => gmailConfig(env)),
    null,
  )
  assert.equal(gmailConfig({ ...env, ENABLE_DELIVERY: 'true' }), null)
  assert.equal(formats.gmailSend.safeParse({ id: 1, ...send, automatic: true }).success, false)
  assert.equal(formats.gmailSend.safeParse({ id: 1, recipient: cfg.to, version: 1 }).success, false)
  assert.throws(() => authorize('gmailSend', { role: 'Operator' }))
  for (const bad of [
    { source: 'Manual' },
    { sender: 'other@demo.test' },
    { customer_email: 'other@demo.test' },
    { subject: 'ML-100010' },
    { direction: 'OUT' },
    { message_id: 'manual-12345' },
  ])
    assert(!eligibleGmail({ ...msg, ...bad }, cfg))
})
test('one approved version and one matching local preview are eligible, uncertain or sent mail is blocked', () => {
  assert.equal(checkApproval(msg, send, cfg), null)
  const preview = {
    ...msg,
    status: 'PREVIEWED',
    preview_status: 'PREVIEWED',
    preview_source: 'Local outbox',
    preview_to: cfg.to,
    preview_body: msg.body,
    outgoing_id: 4,
  }
  assert.equal(checkApproval(preview, send, cfg), null)
  assert(checkApproval({ ...preview, preview_body: 'modified' }, send, cfg))
  for (const status of ['PENDING', 'REJECTED', 'SENDING', 'SENT', 'CHECK_DELIVERY'])
    assert(checkApproval({ ...msg, status }, send, cfg))
  assert(checkApproval({ ...msg, approved_body: 'another text' }, send, cfg))
  assert(checkApproval(msg, { ...send, version: 2 }, cfg))
  assert(checkApproval(msg, { ...send, recipient: 'different@demo.test' }, cfg))
})
test('reply uses exactly the original Gmail message and approved text', () => {
  const mail = composeReply(msg, cfg, original)
  assert.equal(mail.threadId, original.threadId)
  assert.equal(mail.originalId, original.id)
  assert.equal(mail.text, msg.body)
  assert.equal(mail.subject, 'Re: ML-10001')
  assert(!JSON.stringify(mail).includes('other@'))
  assert.throws(() =>
    composeReply(msg, cfg, {
      ...original,
      headers: { ...original.headers, 'delivered-to': 'Delivered-To: other@demo.test' },
    }),
  )
  assert.throws(() => composeReply(msg, cfg, { ...original, id: 'wrong' }))
  assert.throws(() =>
    composeReply(msg, cfg, { ...original, from: [...original.from, { address: 'other@demo.test' }] }),
  )
})
test('only new direct tracking questions qualify for automatic replies', () => {
  assert(automaticStatus(msg, cfg))
  assert(!automaticStatus({ ...msg, received_at: '2026-05-21T08:44:00Z' }, cfg))
  for (const text of [
    'Where is the shipment?',
    'What is the current location?',
    'Please confirm ETA',
    'Where is my shipment ML-10001?',
    'what is the status of ML-10001?',
  ])
    assert(asksForStatus('ML-10001', text, cfg.reference), text)
  for (const text of [
    'Thanks!\nOn Sat, Bob wrote:\n> Where is my shipment?',
    'Quote and status please',
    'Where is ML-20002?',
    'Where is the office?',
    'When is the meeting?',
    'Please cancel this shipment',
    'Where is my shipment? Also change the address.',
    'OK',
  ])
    assert(!asksForStatus('Re: ML-10001', text, cfg.reference), text)
  assert(!asksForStatus('Fwd: ML-10001', 'Where is my shipment?', cfg.reference))
})
test('status templates avoid fictitious locations, stale dates and automated response loops', async () => {
  const now = new Date('2026-12-26T00:00:00Z')
  const s = { ...msg, status: 'In transit', eta: '2027-01-10' }
  const text = statusText(s, now)
  assert(text.includes('10 January 2027') && text.includes('do not have a confirmed current location'))
  assert(!statusText({ ...s, eta: '2025-01-10' }, now).includes('2025'))
  assert(
    statusText({ ...s, last_location: 'Chennai port', location_at: now }, now).includes('Chennai port'),
  )
  const auto = {
    ...msg,
    engine: 'Shipment status template',
    status: 'PENDING',
    body: statusText({ ...s, eta: null }),
  }
  assert.equal(checkApproval(auto, { ...send, automatic: true }, cfg), null)
  assert(checkApproval({ ...auto, shipment_status: 'Delivered' }, { ...send, automatic: true }, cfg))
  const meta = {
    ...original,
    headers: { ...original.headers, 'auto-submitted': 'Auto-Submitted: auto-replied' },
  }
  assert.throws(() => composeReply(auto, cfg, meta, true))
  assert.equal(composeReply(auto, cfg, original, true).text, auto.body)
})

import { calculate } from '../server/desk.js'
test('charge arithmetic rounds once after markup and refuses an empty rate', () => {
  const charges = { freight: 0.1, originFees: 0.2, destinationFees: 0.7, other: 0, markup: 12.5 }
  assert.deepEqual(calculate(charges), { cost: 1, selling: 1.13 })
  assert.throws(
    () => calculate({ ...charges, freight: 0, originFees: 0, destinationFees: 0 }),
    /verified charges/,
  )
})

import { enquiryRequest, submissionInput } from '../server/milog-enquiry.js'

test('MiLog requires an owner, current verified Gmail enquiry and explicit confirmation', () => {
  const details = { origin: 'Chennai', destination: 'Dubai', mode: 'Ocean', cargo: 'Private cargo' }
  const e = {
    id: 9,
    reference: 'ENQ-ABCDEF00',
    revision: 2,
    source: 'Gmail',
    contact: 'Test Sender',
    email: 'test@demo.example',
    milog_verified: true,
    details,
    state: 'SENT',
  }
  const input = submissionInput.parse({
    id: e.id,
    reference: e.reference,
    revision: 2,
    from: 'in',
    to: 'ae',
    test: true,
    confirm: true,
  })
  assert.throws(() => authorize('milogEnquiry', { role: 'Operator' }))
  for (const change of [
    { from: 'India' },
    { to: '' },
    { confirm: false },
    { email: 'other@demo.example' },
    { revision: 0 },
    { test: undefined },
  ])
    assert(!submissionInput.safeParse({ ...input, ...change }).success)
  for (const change of [
    { source: 'Website' },
    { milog_verified: false },
    { state: 'CLOSED' },
    { revision: 3 },
    { id: 8 },
    { details: { ...details, mode: '' } },
    { details: { ...details, origin: 'x\ny' } },
    { contact: '' },
  ])
    assert.equal(enquiryRequest({ ...e, ...change }, input), null)
  const { body } = enquiryRequest(e, input)
  assert.deepEqual(body, {
    name: 'Test Sender [TEST · ENQ-ABCDEF00]',
    email: e.email,
    from_country: 'IN',
    to_country: 'AE',
    from_city: 'Chennai',
    to_city: 'Dubai',
    shipment_type: 'sea',
    message:
      'TEST · ENQ-ABCDEF00 · Chennai → Dubai · Ocean · Integration test only. No booking or quotation required.',
  })
})

test('A lead receipt prevents a second write even before the quote is in the register', async () => {
  let reads = 0
  const r = await createOrFind(
    {},
    {},
    async () => {
      reads++
      return []
    },
    async () => new Response(JSON.stringify({ lead_id: 123 }), { status: 201 }),
    'demo',
  )
  assert.equal(r.state, 'LINKED')
  assert.equal(r.external_id, '123')
  assert.equal(reads, 1)
})

import { timeFacts } from '../server/tracking.js'
import { validatePlan } from '../server/agents.js'

test('Tracking shows actual duration on delivery, regardless of prior ETA',()=>{
 const data=timeFacts({status:'Delivered',departed_on:'2026-12-24',delivered_on:'2026-12-27',eta:'2026-12-29'},'2026-12-28')
 assert.equal(data.transit_days,3)
 assert.equal(data.eta,null)
 assert.equal(data.remaining_days,0)
})
test('No fabricated arrival date, duration or scan when missing',()=>{
 const data=timeFacts({status:'Booked'},'2026-12-28')
 assert.equal(data.transit_days,null)
 assert.equal(data.elapsed_days,null)
 assert.equal(data.remaining_days,null)
 assert(!data.last_location)
})
test('Expired ETA is flagged instead of calculating negative days remaining',()=>{
 const data=timeFacts({status:'In transit',departed_on:'2026-12-21',eta:'2026-12-25'},'2026-12-28')
 assert(data.overdue)
 assert.equal(data.remaining_days,null)
 assert.equal(data.elapsed_days,7)
})
test('Known values win over dropped or mislabelled fields, unsupported claims are removed',()=>{
 const result=validatePlan({record:{details:{origin:'Chennai',destination:'Dubai',weight:'200 kg'}}},
 {summary:'Review',priority:'Normal',actions:[],gaps:[],draft:'',fields:[{field:'origin',value:'Dubai'},{field:'cargo',value:'Electronics'}]})
 assert.deepEqual(result.fields,[{field:'origin',value:'Chennai'},{field:'destination',value:'Dubai'},{field:'weight',value:'200 kg'}])
})
test('Regulated cargo needs urgent review even when the model misses the risk',()=>{
 const out=validatePlan({notes:'Shipment on customs hold'},{summary:'Check',priority:'Normal',actions:[],gaps:[],fields:[],draft:''})
 assert.equal(out.priority,'Urgent')
 assert.match(out.gaps[0],/Qualified review/)
})

import {spokenNumber} from '../src/spoken.js'
test('spoken tracking keeps leading zeros and rejects guesses or unrelated speech',()=>{
  assert.equal(spokenNumber('zero oh one two three, four five six seven eight nine.'),'00123456789')
  assert.equal(spokenNumber('741-120 695 688'),'741120695688')
  for(const words of ['CL-200','one nine','nothing here 123','one two too',''])assert.equal(spokenNumber(words),'')
})

import { registrationFields, proofOfFile, registerEvidence } from '../server/milog-publication.js'
import { documentHash } from '../server/documents.js'
import { isOwnMailbox } from '../server/mailbox.js'

const attachmentBytes = Buffer.from('%PDF-1.4\nsynthetic regression test\n%%EOF')
const storedFile = {
  filename:'CargoLoom-Quotation-ENQ-AABBCCDD-v1.pdf',
  content:attachmentBytes, digest:documentHash(attachmentBytes)
}
const clientQuote = {
  reference:'ENQ-AABBCCDD', recipient:'client@test.invalid', version:1, currency:'USD',
  selling:'595', rates:{sample:true}, data:{
    ...route, mode:'Air', contact:'Example Client', email:'client@test.invalid',
    company:'CargoLoom LIVE TEST', weight:'100 kg', dimensions:'120 × 90 × 80 cm', cargo:'Cotton textiles'
  }
}
const mapped = registrationFields(clientQuote,storedFile)
const attachment = {filename:storedFile.filename, size:attachmentBytes.length, sha256:storedFile.digest}
const remoteRow = {id:'receipt-id', name:mapped.name, email:clientQuote.recipient}
const remoteDetail = {...remoteRow, attachments:[attachment]}

test('website quote sends reference, route, kg, dimensions and an explicitly labelled sample',()=>{
  assert.equal(mapped.shipment_type,'air')
  assert.equal(mapped.reference,clientQuote.reference)
  assert.equal(mapped.email,clientQuote.recipient)
  assert.equal(mapped.weight,100)
  assert.equal(mapped.cargo_description,'Cotton textiles')
  assert.deepEqual(mapped.pallets,[{qty:1,length:120,width:90,height:80,weight:100}])
  assert.match(mapped.message,/TEST ONLY.*ENQ-AABBCCDD.*USD 595\.00/)
  assert.ok(mapped.message.includes(storedFile.filename))
})
test('MiLog proof requires a matching file with independently checkable metadata or content',()=>{
  assert.equal(proofOfFile(remoteDetail,storedFile),'Digest verified')
  assert.equal(proofOfFile({files:[{name:attachment.filename,content_base64:attachmentBytes.toString('base64')}]},storedFile),'Digest verified')
  assert.equal(proofOfFile({documents:[{name:attachment.filename,size_bytes:attachment.size}]},storedFile),'Name and size verified')
})
test('missing, mismatched or contradictory attachments never prove upload',()=>{
  for(const bad of [{filename:attachment.filename,id:'123',url:'somewhere'},null,
    {...attachment,filename:'other.pdf'},{...attachment,size:0},{...attachment,sha256:'wrong'},
    {...attachment,content_base64:'ZmFrZQ=='}]){
    assert.equal(proofOfFile({attachments:[bad]},storedFile),null)
  }
})
test('a successful POST or quote detail without the corresponding register row is insufficient',()=>{
  for(const rows of [[],[remoteRow,remoteRow],[{...remoteRow,id:'other-id'}],
    [{...remoteRow,email:'other@test.invalid'}],[{...remoteRow,name:'other',message:'ENQ-AABBCCDD5'}]]){
    assert.deepEqual(registerEvidence(rows,remoteDetail,remoteRow.id,clientQuote,mapped,storedFile),
      {registered:false,proof:null})
  }
})
test('only an attachment on the matching quote can confirm the register and file together',()=>{
  for(const detail of [null,{...remoteDetail,id:'other'},{...remoteDetail,email:'someone@test.invalid'}])
    assert.deepEqual(registerEvidence([remoteRow],detail,remoteRow.id,clientQuote,mapped,storedFile),
      {registered:true,proof:null})
  assert.deepEqual(registerEvidence([remoteRow],remoteDetail,remoteRow.id,clientQuote,mapped,storedFile),
    {registered:true,proof:'Digest verified'})
})
test('test recipient excludes sending account aliases and permits a different Gmail inbox',()=>{
  const setting = {GMAIL_FROM:'ExampleSender@gmail.com', STAFF_SIGNIN_EMAIL:'agent@test.invalid'}
  for(const recipient of ['examplesender@gmail.com','example.sender+qa@googlemail.com','Agent@Test.invalid'])
    assert.equal(isOwnMailbox(recipient,setting),true)
  assert.equal(isOwnMailbox('senderexample@gmail.com',setting),false)
})

import { quotePayload,receiptInfo,needsPalletFix } from '../server/milog-publication.js'
import { quotesURL } from '../server/milog.js'
import { spokenUpdate } from '../server/tracking.js'
test('MiLog project scope stays on one origin for list, detail and attachment',()=>{
 const key='1'.repeat(32)
 for(const path of ['','/receipt-id','/receipt-id/attachments']){
  const u=new URL(quotesURL(path,key))
  assert.equal(u.href,'https://portal.milog.org/api/quotes'+path+'?project_id='+key)
 }
 assert.throws(()=>quotesURL('/../outside',key))
})
test('MiLog receives JSON text for pallets and the exact stored PDF bytes',()=>{
 const body=quotePayload(mapped,storedFile)
 assert.equal(typeof body.pallet_details,'string')
 assert.deepEqual(JSON.parse(body.pallet_details),mapped.pallets)
 assert.deepEqual(Buffer.from(body.attachments[0].content_base64,'base64'),storedFile.content)
 assert.throws(()=>quotePayload(mapped,{...storedFile,digest:'wrong'}))
 const info=receiptInfo({status:'pending',attachments:[]},storedFile)
 assert.equal(info.attachmentCount,0)
 assert.equal(info.returnedAttachment,null)
 assert.equal(receiptInfo({quote:body},storedFile).returnedAttachment,'Digest verified')
})
test('only a known pallet validation rejection without a receipt can be retried once',()=>{
 const r={crm:'Rejected',publication:{http:422,state:'Rejected',error:'body.pallet_details Input should be a valid string'}}
 assert.ok(needsPalletFix(r))
 for(const changes of [{external_id:'remote'},{http:500},{error:'different'},{repaired:true},{state:'Sending'}])
   assert.equal(needsPalletFix({...r,publication:{...r.publication,...changes}}),false)
})
const sampleTrip = {reference:'SECRET-TEST',email:'a@test.invalid',mode:'Air',status:'In transit',origin:'Chennai',
 destination:'Dubai',last_location:'Doha',location_at:'2026-12-27T14:00:00Z',departed_on:'2026-12-24',eta:'2026-12-29'}
test('voice gives route, date, location and transit time without contacts or IDs',()=>{
 const answer=spokenUpdate(timeFacts(sampleTrip,'2026-12-27'))
 for(const field of ['Chennai','Dubai','Doha','December 24','December 29','5 days','3 days','2 days'])assert.ok(answer.includes(field),field)
 assert.doesNotMatch(answer,/SECRET|@|undefined|null/)
})
test('voice does not present a past ETA as current, invent stops or speak estimates for a delivery',()=>{
 const late=spokenUpdate(timeFacts({...sampleTrip,last_location:null},'2026-12-30'))
 assert.match(late,/estimate has passed/)
 assert.doesNotMatch(late,/Doha|December 29|until estimated arrival/)
 const delivered=spokenUpdate(timeFacts({...sampleTrip,status:'Delivered',delivered_on:'2026-12-28'},'2026-12-30'))
 assert.match(delivered,/Delivered on December 28/)
 assert.match(delivered,/4 days/)
 assert.doesNotMatch(delivered,/estimated|December 29/i)
})

import {quoteAnswer,trackingAnswer} from '../server/tracking.js'
import {spokenRequest} from '../src/spoken.js'
test('spoken number and quotation request work together or in separate turns',()=>{
  assert.deepEqual(spokenRequest("My shipment number is seven four one one two zero six nine five six eight eight. What's my quotation?"),
    {code:'741120695688',question:"what's my quotation?"})
  assert.deepEqual(spokenRequest('000 123 345'),{code:'000123345',question:''})
  assert.deepEqual(spokenRequest('123456789012, and tell me the price'),{code:'123456789012',question:'tell me the price'})
  for(const s of ['what is my quote','one too three','123 unknown 456','123 what is 456'])assert.equal(spokenRequest(s),null)
})
test('question-only answers isolate the linked quote, status and destination',()=>{
  const q={sample:true,currency:'USD',selling:'595.00',valid_until:'2099-12-29'}
  const facts=timeFacts(sampleTrip,'2026-12-27')
  assert.equal(trackingAnswer(facts,['quotation'],q),'The sample quotation is USD 595.00.')
  assert.equal(trackingAnswer(facts,['location'],q),'Last reported in Doha.')
  assert.equal(trackingAnswer(facts,['destination'],q),'The destination is Dubai.')
  assert.equal(trackingAnswer(facts,['remaining'],q),'2 days until estimated arrival.')
  assert.equal(trackingAnswer(facts,['eta'],q),'Estimated arrival is 2026-12-29.')
})
test('unissued and expired quotations never disclose a price',()=>{
 assert.doesNotMatch(quoteAnswer(null),/[0-9]/)
 assert.match(quoteAnswer({selling:300,currency:'USD',valid_until:'2001-01-01'}),/expired/)
 assert.doesNotMatch(quoteAnswer({selling:300,currency:'USD',valid_until:'2001-01-01'}),/300/)
 assert.equal(quoteAnswer({selling:300,currency:'EUR',valid_until:'2099-01-01'}),'Your quotation is EUR 300.00.')
})

import { handsFreeCall } from '../src/spoken.js'
import { registeredId } from '../server/milog-publication.js'
test('a missing pending ID can resolve to a unique registered reference with the correct recipient and project',()=>{
 const p={external_id:'temp',detailHttp:404}
 const row={...remoteRow,sender_reference:clientQuote.reference,project_id:'our-project'}
 const lookup=rows=>registeredId(rows,p,clientQuote,null,'our-project')
 assert.equal(lookup([row]),'receipt-id')
 assert.equal(lookup([{...row,email:'another@test.invalid'}]),'temp')
 assert.equal(lookup([{...row,project_id:'another-project'}]),'temp')
 assert.throws(()=>lookup([row,{...row,id:'second'}]))
})
test('one stream survives a quiet turn and ends even while the answer is playing',async()=>{
 let opened=0,recognizer,stopped=0,speaking=false,rearm,turns=[]
 const track={readyState:'live',stop(){stopped++;this.readyState='ended'}}
 const stream={getTracks:()=>[track],getAudioTracks:()=>[track]}
 class R{start(t){assert.equal(t,track);recognizer=this}abort(){this.onend()}}
 const call=handsFreeCall({Recognition:R,acquire:async()=>{opened++;return stream},
   handle:async s=>turns.push(s),notify(){},finish(){},speaking:()=>speaking,
   clock:{setTimeout(fn){rearm=fn},clearTimeout(){rearm=null}}})
 await Promise.resolve()
 const say=text=>recognizer.onresult({results:[Object.assign([{transcript:text}],{isFinal:true})]})
 await say('where is it now')
 recognizer.onerror({error:'no-speech'});recognizer.onend();rearm()
 await say('what is my quotation')
 assert.deepEqual(turns,['where is it now','what is my quotation'])
 assert.equal(opened,1);assert.equal(stopped,0)
 speaking=true;await say('end call')
 call.end();assert.equal(stopped,1)
})
test('late microphone permission after cancellation releases the stream without listening',async()=>{
 let provide,closed=0
 const call=handsFreeCall({acquire:()=>new Promise(r=>{provide=r}),finish(){}})
 call.end()
 provide({getTracks:()=>[{stop(){closed++}}]})
 await new Promise(r=>setImmediate(r))
 assert.equal(closed,1)
})

import {projectURL} from '../server/milog.js'
import {checkDetail,matchingDetail} from '../server/milog-publication.js'
test('Project creation identifies the EU form while readback stays in the same project',()=>{
 const env={MILOG_PROJECT:'a'.repeat(32),MILOG_REGION:'eu',MILOG_WIDGET_KEY:'SampleWidget'}
 for(const creating of [true,false]){
   const u=new URL(projectURL('',creating,env))
   assert.equal(u.origin,'https://portal.milog.org')
   assert.equal(u.searchParams.get('region'),'eu')
   assert.equal(u.searchParams.get('project_id'),env.MILOG_PROJECT)
   assert.equal(u.searchParams.get('project'),env.MILOG_PROJECT)
   assert.equal(u.searchParams.get('widget_key'),creating?env.MILOG_WIDGET_KEY:null)
 }
 assert.throws(()=>projectURL('/file',true,env))
 assert.throws(()=>projectURL('',true,{...env,MILOG_REGION:'evil&test'}))
})
test('Custom fields hold the labelled quote and reference and never prove attachment storage',()=>{
 assert.equal(mapped.custom_fields.quotation_reference,clientQuote.reference)
 assert.match(mapped.custom_fields.quotation_amount,/sample only.*USD 595/)
 assert.equal(mapped.custom_fields.quotation_file,storedFile.filename)
 const row={...remoteRow,name:'Test',custom_fields:mapped.custom_fields}
 assert.equal(registeredId([row],{external_id:'old',detailHttp:404},clientQuote,null),row.id)
 assert.deepEqual(registerEvidence([row],row,row.id,clientQuote,mapped,storedFile),{registered:true,proof:null})
})
test('404 reads wait for a register row or a canonical replacement ID',()=>{
 const prior={external_id:'pending',detailHttp:404}
 assert.equal(checkDetail([],'pending',{}),true)
 assert.equal(checkDetail([],'pending',prior),false)
 assert.equal(checkDetail([remoteRow],remoteRow.id,prior),true)
 assert.equal(checkDetail([{id:'pending'}],'pending',prior),true)
 assert.equal(checkDetail([remoteRow],remoteRow.id,{...prior,projectMatch:false}),false)
})
test('Conflicting detail data blocks attachment even if the register row matches',()=>{
 for(const row of [{...remoteRow,sender_reference:'other'},{...remoteRow,email:'other@test.invalid'},{...remoteRow,id:'other'},null]){
  assert.equal(matchingDetail(row,remoteRow.id,clientQuote),false)
 }
 assert.equal(matchingDetail(remoteRow,remoteRow.id,clientQuote),true)
})
import {mayAttach} from '../server/milog-publication.js'
test('A failed upload to a missing receipt can recover only on a different confirmed quote',()=>{
 const saved={registered:true,detailMatches:true,detailHttp:200,receipt_id:'pending',external_id:'canonical'}
 assert.equal(mayAttach(saved),true)
 assert.equal(mayAttach({...saved,upload:{http:404}}),true)
 for(const delta of [{receipt_id:'canonical',upload:{http:404}},{upload:{http:404,target:'canonical'}},
  {upload:{http:500}},{upload:{state:'Sending'}},{detailMatches:false},{fileConflict:true},
  {projectMatch:false},{proof:'verified'},{registered:false},{detailHttp:404}]){
  assert.equal(mayAttach({...saved,...delta}),false)
 }
 assert.equal(normalizeQuote({quote_id:'canonical'})[0],'canonical')
})
