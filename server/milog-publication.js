// n8n passes an opaque ticket id. Only the service can select a recipient, PDF or project.
import {z} from 'zod'
import {one,live,transaction,workspace} from './db.js'
import {documentFor,documentHash} from './documents.js'
import {secret,listQuotes,normalizeQuote,sync,projectURL} from './milog.js'
import { isOwnMailbox } from './mailbox.js'
import {requestFields,findExisting} from './milog-write.js'

const project=process.env.MILOG_PROJECT
const safeId=x=>typeof x==='string'&&/^[a-zA-Z0-9_-]{1,100}$/.test(x)?x:null
const text=(s,n=120)=>String(s||'').replace(/mk_[\w-]+/g,'[private]').replace(/[\x00-\x1f]/g,' ').slice(0,n)
const read=()=>({Authorization:'Bearer '+secret('milog'),'X-Project-Id':project})
const http=(url,opts)=>fetch(url,{...opts,redirect:'error',signal:AbortSignal.timeout(20000)})
const rowsql=`SELECT q.*,e.reference,t.data,t.crm,t.id AS ticket
 FROM client_tickets t JOIN enquiries e ON e.reference=t.ref AND e.thread_id=t.id::text
 JOIN customers u ON u.id=e.customer_id AND u.email=t.data->>'email'
 JOIN quotations q ON q.enquiry_id=e.id AND q.recipient=u.email AND q.revision=e.revision
 WHERE e.source='Website' AND t.id=$1 AND t.data->>'category'='Quote'
 AND q.status IN ('SAMPLE','APPROVED','SENT') ORDER BY q.version DESC LIMIT 1`
export function registrationFields(q,doc) {
 const a=q.data
 const test=a.company==='CargoLoom LIVE TEST'
 const fields=requestFields({...a,customer:a.contact,reference:q.reference},{...a,test})
 const dimensions=a.dimensions?.match(/^(\d+(?:\.\d+)?)\s*[x×]\s*(\d+(?:\.\d+)?)\s*[x×]\s*(\d+(?:\.\d+)?)\s*cm$/i)
 const kg=parseFloat(a.weight)
 const label=(test?'TEST ONLY. No action or booking required. ':'')+q.reference+' / v'+q.version
 const price=(q.rates.sample?'Internal sample only, no offer. ':'')+q.currency+' '+Number(q.selling).toFixed(2)
 const pallets=dimensions?[{qty:1,length:+dimensions[1],width:+dimensions[2],height:+dimensions[3],weight:kg}]:null
 return {...fields,project_id:project,reference:q.reference,sender_reference:q.reference,
   custom_fields:{
    quotation_reference:q.reference,quotation_version:String(q.version),quotation_file:doc.filename,
    quotation_amount:price,quotation_type:q.rates.sample?'SAMPLE ONLY - no offer or booking':'Quotation',
    ...(q.valid_until?{quotation_valid_until:q.valid_until}:{})
   },
   message:[label,a.origin+' to '+a.destination,a.mode,a.cargo,a.weight,a.dimensions,price,doc.filename].filter(Boolean).join(' | '),
   ...(Number.isFinite(kg)&&kg>0?{weight_kg:kg,weight:kg}:{}),
   cargo_description:a.cargo,phone:a.phone||'',
   ...(pallets?{pallets,pallet_count:1,pallet_details:JSON.stringify(pallets)}:{})}
}
export function proofOfFile(data,doc){
 const attachments=[data?.attachments,data?.files,data?.documents].filter(Array.isArray).flat()
 for(const f of attachments){
  if(!f||typeof f!=='object'||(f.filename||f.name||f.file_name||f.original_name)!==doc.filename)continue
  const hash=f.sha256||f.digest
  const size=f.size_bytes??f.size
  if(size!=null&&Number(size)!==doc.content.length)continue
  if(hash!=null&&hash!==doc.digest)continue
  if(f.content_base64!=null){
    if(typeof f.content_base64!=='string'||documentHash(Buffer.from(f.content_base64,'base64'))!==doc.digest)continue
    return 'Digest verified'
  }
  if(hash===doc.digest)return 'Digest verified'
  if(Number(size)===doc.content.length)return 'Name and size verified'
 }
 return null
}
const inProject=(row,scope=project)=>{
 const target=row?.project_id||row?.project?.id||row?.tenant_id
 return !target||!scope||target===scope
}
const referenceMatches=(row,q)=>[row.reference,row.sender_reference,row.custom_fields?.quotation_reference].includes(q.reference)
const registerId=row=>safeId(row?.id)||safeId(row?.uuid)||safeId(row?.quote_id)
export function mayAttach(p){
 if(!p?.registered||!p.detailMatches||p.detailHttp!==200||!safeId(p.external_id)||
    p.projectMatch===false||p.proof||p.returnedAttachment||p.fileConflict)return false
 // A confirmed 404 against the old receipt never uploaded a file. Only a
 // different, verified register record can receive a fresh attempt.
 if(!p.upload)return true
 return p.upload.http===404&&!!p.receipt_id&&p.receipt_id!==p.external_id&&
   (p.upload.target||p.receipt_id)===p.receipt_id
}
const sameFileName=(row,doc)=>[row?.attachments,row?.documents,row?.files].filter(Array.isArray).flat()
 .some(f=>[f?.filename,f?.name,f?.file_name,f?.original_name].includes(doc.filename))
// A pending intake ID may differ from the later register ID. Rebind only if
// the receipt cannot be found and exactly one row matches the reference and recipient.
export function registeredId(rows,prior,q,known,scope=project){
 const id=safeId(prior.external_id)
 const present=id&&rows.some(row=>registerId(row)===id&&inProject(row,scope))
 if(present||prior.registered||prior.projectMatch===false)return id
 if(id&&prior.detailHttp!==404)return id
 const exact=rows.filter(row=>normalizeQuote(row)[3]===q.recipient&&
   inProject(row,scope)&&registerId(row)&&referenceMatches(row,q))
 if(exact.length>1)throw Error('Ambiguous register reference')
 return exact.length?registerId(exact[0]):id||safeId(known)
}
export function registerEvidence(rows,detail,id,q,fields,doc){
 const matches=rows.filter(row=>safeId(id)&&registerId(row)===id&&inProject(row))
 const row=matches.length===1?matches[0]:null
 const registered=!!row&&normalizeQuote(row)[3]===q.recipient&&
    (referenceMatches(row,q)||row.name===fields.name||String(row.message||'').split(/[^A-Za-z0-9-]+/).includes(q.reference))
 if(!registered)return {registered:false,proof:null}
 const same=matchingDetail(detail,id,q)
 return {registered:true,proof:(same&&proofOfFile(detail,doc))||proofOfFile(row,doc)}
}
export function matchingDetail(detail,id,q){
 if(!id||registerId(detail)!==id||!inProject(detail))return false
 const email=normalizeQuote(detail)[3]
 return (!email||email===q.recipient)&&(!detail.sender_reference||detail.sender_reference===q.reference)
   &&(!detail.custom_fields?.quotation_reference||detail.custom_fields.quotation_reference===q.reference)
}
export function checkDetail(rows,id,prior){
 if(!id||prior.projectMatch===false)return false
 // Once MiLog rejects a pending ID, wait for a row or a canonical replacement.
 return id!==prior.external_id||prior.detailHttp!==404||rows.some(row=>registerId(row)===id&&inProject(row))
}
export function quotePayload(fields,doc){
 if(!doc.content?.length||documentHash(doc.content)!==doc.digest||!doc.content.subarray(0,5).equals(Buffer.from('%PDF-')))throw Error('Invalid quote PDF')
 return {...fields,attachments:[{filename:doc.filename,name:doc.filename,content_type:'application/pdf',
    size:doc.content.length,sha256:doc.digest,content_base64:doc.content.toString('base64')}]}
}
export function receiptInfo(value,doc,projectId=project){
 const body=value?.quote||value?.data||value||{}
 const target=body.project_id||body.project?.id||body.tenant_id
 const files=Array.isArray(body.attachments)?body.attachments:[]
 return {
   format:'json',status:text(body.status||''),number:text(body.quote_number||body.number||''),
   source:text(body.source,36),dealId:safeId(body.crm_deal_id),dealNumber:text(body.crm_deal_number,35),
   customReferenceMatches:!!body.sender_reference&&body.custom_fields?.quotation_reference===body.sender_reference,
   hasPrice:body.price!=null,hasFileAction:JSON.stringify(body.document_actions||{}).toLowerCase().includes('upload'),
   projectMatch:target?String(target)===projectId:null,
   attachmentCount:files.length,returnedAttachment:proofOfFile(body,doc),
   fileFields:files.length?Object.keys(files[0]||{}).filter(k=>/^[A-Za-z_]{1,40}$/.test(k)).slice(0,24):[],
   hasClient:!!body.client_id,hasReference:!!(body.reference||body.sender_reference),
   fields:Object.keys(body).filter(k=>/^[a-z_]{1,40}$/i.test(k)).slice(0,150)
 }
}
async function submit(q,doc,fields){
 const r=await http(projectURL('',true),{method:'POST',headers:{Authorization:'Bearer '+secret('milog-writer'),
  'Content-Type':'application/json','X-Project-Id':project,'Idempotency-Key':'cargoloom-'+q.reference+'-'+q.version},
  body:JSON.stringify(quotePayload(fields,doc))})
 const data=await r.json().catch(()=>({}))
 const info={http:r.status,...receiptInfo(data,doc),hasLocation:r.headers.has('location'),hasLink:r.headers.has('link')}
 if(!r.ok){
  const reason=Array.isArray(data.detail)?data.detail.map(d=>[d.loc?.join('.'),d.msg].join(' ')).join(', '):data.detail||data.error
  return {...info,state:[400,401,403,405,415,422].includes(r.status)?'Rejected':'Check submission',error:text(reason,240)}
 }
 return {...info,state:'Submitted',external_id:safeId(String(data.quote_id||data.quote?.id||data.id||data.data?.id||data.lead_id||''))}
}
async function store(q,progress){
 const status=progress.external_id?(progress.registered?'LINKED · ':'RECEIPT · ')+progress.external_id:progress.state
 await transaction(async c=>{
   await c.query('UPDATE quotations SET publication=publication || $2::jsonb WHERE id=$1',[q.id,{...progress,updated:new Date().toISOString()}])
   await c.query('UPDATE client_tickets SET crm=$2 WHERE id=$1',[q.ticket,status])
 })
}
// A schema rejection before an ID was issued is safe to retry after this specific correction.
// A timeout, a 5xx, a receipt or an earlier repair must never create a second quote.
export function needsPalletFix(q){
 const p=q?.publication
 return q?.crm==='Rejected'&&p?.state==='Rejected'&&p.http===422&&
  p.error==='body.pallet_details Input should be a valid string'&&!p.external_id&&!p.repaired
}
export async function publish(path,input){
 const id=z.uuid().parse(input.id)
 return workspace(false,async()=>{
  const initial=path==='milog-submit'
  const q=await transaction(async c=>{
   const r=await one(c,rowsql+' FOR UPDATE OF t,q',[id])
   if(!r)return null
   if(r.data.consent!=='yes'||/(?:\.invalid|@example\.(?:com|org|net))$/i.test(r.recipient))return null
   if(!initial)return r.publication?r:null
   const repair=needsPalletFix(r)
   if(!repair&&(r.crm!=='Queued'||r.publication))return null
   const file=await documentFor(c,r)
   if(repair&&r.publication.digest!==file.digest)throw Error('Document changed')
   const start={state:'Sending',execution:text(input.execution),digest:file.digest,filename:file.filename}
   if(repair)start.repaired={reason:'pallet_details format',http:422,execution:r.publication.execution}
   await c.query("UPDATE client_tickets SET crm='Submitting PDF' WHERE id=$1",[id])
   await c.query('UPDATE quotations SET publication=$2::jsonb WHERE id=$1',[r.id,start])
   return {...r,publication:start}
  })
  if(!q){
   if(initial)await live.query(`UPDATE client_tickets SET crm=CASE WHEN data->>'email' ~* '(\\.invalid|@example\\.(com|org|net))$'
    THEN 'Test only' WHEN data->>'category'='Quote' THEN 'Waiting for PDF' ELSE 'Route needed' END WHERE id=$1 AND crm='Queued'`,[id])
   return {id,skipped:true}
  }
  const doc=await documentFor(live,q)
  const prior=q.publication
  if(doc.digest!==prior.digest)throw Error('Document changed')
  const fields=registrationFields(q,doc)
  let progress={...prior}
  try{
   if(!secret('milog-writer')||!secret('milog')||!/^[a-f0-9]{32}$/.test(project||''))throw Error('Missing MiLog configuration')
   const rows=await listQuotes()
   const known=findExisting(rows,{email:q.recipient,reference:q.reference},fields)
   if(initial&&!known&&!registeredId(rows,prior,q,null)){
     progress={...progress,...await submit(q,doc,fields)}
   }else{
    const external_id=registeredId(rows,prior,q,known)
    if(prior.external_id&&external_id!==prior.external_id)progress.receipt_id=prior.external_id
    let detail=null
    progress.registerCount=rows.length
    progress.detailMatches=false
    if(checkDetail(rows,external_id,prior)){
      const response=await http(projectURL('/'+external_id),{headers:read()})
      progress.detailHttp=response.status
      progress.lookupAt=new Date().toISOString()
      if(response.ok){
       const raw=await response.json()
       detail=raw.quote||raw.data||raw
       progress.detailKeys=Object.keys(detail).slice(0,60)
       progress.detailMatches=matchingDetail(detail,external_id,q)
      }
    }
    const {registered:matched,proof:evidence}=registerEvidence(rows,detail,external_id,q,fields,doc)
    progress.fileConflict=!!matched&&!evidence&&(sameFileName(detail,doc)||rows.some(row=>registerId(row)===external_id&&sameFileName(row,doc)))
    progress={...progress,external_id,registered:!!matched,proof:evidence||null,
      state:matched?(evidence?'PDF registered':'File unconfirmed'):external_id?'Receipt only':prior.state}
    await sync()
   }
  }catch{
    progress.state=initial?'Check submission':'Check register'
  }
  if(!initial)delete progress.upload
  await store(q,progress)
  return {id,state:progress.state,reference:q.reference,registered:!!progress.registered,proof:progress.proof||null,
    detailHttp:progress.detailHttp??null,attachmentHttp:prior.upload?.http??null,receiptReceived:!!progress.external_id}
 })
}

// This route never accepts a target address or document from a public request.
export async function testDelivery(path,body){
 const id=z.uuid().parse(body.id)
 return workspace(false,()=>transaction(async c=>{
  const authorization=await one(c,'SELECT * FROM test_deliveries WHERE ticket=$1 FOR UPDATE',[id])
  if(!authorization)return {id}
  if(path==='quote-receipt'){
   if(/^[0-9a-f]{12,32}$/i.test(body.receipt)&&authorization.claimed_at&&!authorization.gmail_receipt){
    await c.query("UPDATE quotations SET test_copy_receipt=$1 WHERE id=$2 AND test_copy_receipt='CHECK_SENT'",[body.receipt,authorization.quote_id])
    await c.query('UPDATE test_deliveries SET gmail_receipt=$1 WHERE ticket=$2',[body.receipt,id])
   }
   return {id}
  }
  if(authorization.claimed_at||authorization.expires<=new Date()||process.env.ENABLE_GMAIL_SEND!=='true')return {id}
  const q=await one(c,rowsql+' FOR UPDATE OF q,t',[id])
  if(!q||q.status!=='SAMPLE'||q.test_copy_receipt||q.data.consent!=='yes'||q.data.company!=='CargoLoom LIVE TEST'
    ||q.recipient!==authorization.recipient||isOwnMailbox(q.recipient))return {id}
  const doc=await documentFor(c,q)
  await c.query("UPDATE quotations SET test_copy_receipt='CHECK_SENT' WHERE id=$1",[q.id])
  await c.query('UPDATE test_deliveries SET claimed_at=now(),quote_id=$1 WHERE ticket=$2',[q.id,id])
  return {id,reference:q.reference,recipient:q.recipient,filename:doc.filename,pdf:doc.content.toString('base64')}
 }))
}
// Keep the result of each upload attempt. Never repeat a POST on a lost response.
export async function attachQuote(body){
 const id=z.uuid().parse(body.id)
 const locked=await workspace(false,()=>transaction(async c=>{
  const q=await one(c,rowsql+' FOR UPDATE OF q,t',[id])
  const p=q?.publication
  if(!mayAttach(p)||p.state==='Rejected')return null
  const doc=await documentFor(c,q)
  if(doc.digest!==p.digest||q.data.consent!=='yes'||q.crm!=='LINKED · '+p.external_id)return null
  const claim={state:'Sending',at:new Date().toISOString(),execution:text(body.execution),target:p.external_id,
    ...(p.upload?{previousHttp:p.upload.http,previousTarget:p.receipt_id}:{})}
  await c.query("UPDATE quotations SET publication=jsonb_set(publication,'{upload}',$1::jsonb) WHERE id=$2",[claim,q.id])
  return {q,doc,claim}
 }))
 if(!locked)return {id,skipped:true}
 const {q,doc,claim}=locked
 let result={...claim,state:'Check upload'}
 try{
   const form=new FormData()
   form.append('file',new Blob([doc.content],{type:'application/pdf'}),doc.filename)
   const response=await http(projectURL('/'+q.publication.external_id+'/attachments'),{method:'POST',headers:{
    Authorization:'Bearer '+secret('milog-writer'),'X-Project-Id':project,
    'Idempotency-Key':'cargoloom-pdf-'+doc.digest
   },body:form})
   const data=await response.json().catch(()=>({}))
   result={...claim,http:response.status,state:response.ok?'Awaiting verification':'Upload unavailable',
    error:response.ok?undefined:text(data.detail||data.error,120)}
 }catch{}
 await live.query("UPDATE quotations SET publication=jsonb_set(publication,'{upload}',$1::jsonb) WHERE id=$2",[result,q.id])
 return {id,status:result.http}
}
// An independent timer checks one recent receipt once. No Gmail or quote
// creation is possible on this route. SKIP LOCKED permits concurrent workers.
export async function earlyCheck(execution){
 const run=text(execution,40)
 if(!/^[0-9]+$/.test(run))throw Error('Missing execution number')
 const {rows}=await live.query(`WITH due AS (
   SELECT q.id AS quote,t.id AS ticket FROM client_tickets t
   JOIN enquiries e ON e.reference=t.ref AND e.thread_id=t.id::text AND e.source='Website'
   JOIN quotations q ON q.enquiry_id=e.id AND q.revision=e.revision
   WHERE t.created BETWEEN now()-interval '30 minutes' AND now()-interval '2 minutes'
     AND q.status IN ('SAMPLE','APPROVED','SENT') AND q.publication->>'state'='Receipt only'
     AND q.publication->>'external_id' IS NOT NULL AND q.publication->>'proof' IS NULL
     AND q.publication->'earlyCheck' IS NULL
   ORDER BY t.created LIMIT 1 FOR UPDATE OF q SKIP LOCKED
 ) UPDATE quotations q SET publication=jsonb_set(q.publication,'{earlyCheck}',
   jsonb_build_object('execution',$1::text,'at',now())) FROM due WHERE q.id=due.quote
   RETURNING due.ticket AS id`,[run])
 return verifyPending(rows,run)
}
export async function reconcile(){
 const {rows}=await live.query(`SELECT t.id,t.crm,q.publication FROM client_tickets t JOIN enquiries e ON t.ref=e.reference
 JOIN quotations q ON q.enquiry_id=e.id AND q.revision=e.revision
 WHERE q.publication IS NOT NULL AND q.publication->>'proof' IS NULL
 AND q.status IN ('SAMPLE','APPROVED','SENT') AND t.created>now()-interval '7 days'
 AND (q.publication->>'external_id' IS NOT NULL OR q.publication->>'state'='Check submission'
 OR (q.publication->>'http'='422' AND q.publication->>'error'='body.pallet_details Input should be a valid string'
 AND q.publication->'repaired' IS NULL AND t.crm='Rejected'))
 ORDER BY (q.publication->>'updated') NULLS FIRST LIMIT 5`)
 return verifyPending(rows)
}
async function verifyPending(rows,execution='scheduled'){
 let verified=0,registered=0
 for(const entry of rows){
  const {id}=entry
  if(execution==='scheduled'&&needsPalletFix(entry))await publish('milog-submit',{id,execution})
  const response=await publish('milog-verify',{id})
  if(response.registered)registered++
  if(response.registered&&!response.proof){
   const attempt=await attachQuote({id,execution})
   if(attempt.status>=200&&attempt.status<300&&(await publish('milog-verify',{id})).proof)verified++
  }else if(response.proof)verified++
 }
 return {verified,registered,checked:rows.length,pending:rows.length-verified}
}
