import {randomUUID} from 'node:crypto'
import {z} from 'zod'
import {live} from './db.js'
import {ensure} from './actions.js'
const pending=new Map()
const fields=['quotation','origin','destination','elapsed','remaining','summary','status','location','eta','route','mode','updated','departure','duration','history','support']
const number=z.string().trim().min(1).max(90).toUpperCase()
const input=z.object({reference:number,question:z.string().trim().min(1).max(300),history:z.array(z.string().max(300)).max(4).default([])})
export function timeFacts(s,today=new Date().toISOString().slice(0,10)){
 const done=s.status==='Delivered'
 const start=s.departed_on
 const date=done?s.delivered_on:s.eta
 const diff=(a,b)=>a&&b&&b>=a?Math.round((Date.parse(b)-Date.parse(a))/86400000):null
 return {...s,eta:done?null:date,overdue:!!(!done&&date&&date<today),transit_days:diff(start,date),elapsed_days:diff(start,done?date:today),remaining_days:done?0:diff(today,date)}
}
async function shipmentFacts({reference}){
 // The public number is the tracking code if present. Never expose an internal identifier,
 // client, address book entry or other match when a public number is ambiguous.
 const {rows}=await live.query(`SELECT $1::text AS reference,s.status,s.origin,s.destination,s.mode,s.last_location,
 s.location_at,s.updated_at,s.eta,s.departed_on,s.delivered_on,
 (SELECT json_agg(v) FROM (SELECT status,location,recorded FROM shipment_events
 WHERE shipment_id=s.id ORDER BY recorded DESC,id DESC LIMIT 30) v) AS events
 FROM shipments s WHERE upper(coalesce(nullif(tracking_code,''),reference))=$1 LIMIT 2`,[reference])
 return rows.length===1?timeFacts(rows[0]):null
}
// The public number must first resolve to exactly one shipment. Only a document
// already issued for this customer and booking can supply the spoken amount.
async function issuedQuote(reference){
 const {rows}=await live.query(`WITH selected AS (
   SELECT id,booking_enquiry,customer_id FROM shipments
   WHERE upper(coalesce(nullif(tracking_code,''),reference))=$1 LIMIT 2
 )
 SELECT q.selling,q.currency,q.valid_until,q.status='SAMPLE' AS sample
 FROM selected s JOIN enquiries e ON e.id=s.booking_enquiry AND e.customer_id=s.customer_id
 JOIN customers c ON c.id=e.customer_id
 JOIN LATERAL (SELECT * FROM quotations WHERE enquiry_id=e.id AND revision=e.revision
               ORDER BY version DESC LIMIT 1) q ON q.recipient=c.email
 JOIN quotation_documents d ON d.quote_id=q.id AND d.recipient=q.recipient AND d.body=q.body
 WHERE (SELECT count(*) FROM selected)=1 AND (
  (q.status='SENT' AND q.sent_at IS NOT NULL AND EXISTS(
    SELECT 1 FROM emails m WHERE m.id=q.outgoing_id AND m.status='SENT' AND m.recipient=c.email AND m.direction='OUT'))
  OR (q.status='SAMPLE' AND q.rates->>'sample'='true' AND e.company='CargoLoom LIVE TEST'
    AND q.test_copy_receipt ~ '^[0-9a-f]{12,32}$'))`,[reference])
 return rows.length===1?rows[0]:null
}
export function quoteAnswer(q,today=new Date().toISOString().slice(0,10)){
 if(!q||!q.valid_until||!/^[A-Z]{3}$/.test(q.currency)||!(Number(q.selling)>0)||!Number.isFinite(Number(q.selling)))
   return 'There is no issued quotation for this shipment.'
 if(q.valid_until<today)return 'That quotation has expired. Please request an updated price.'
 return (q.sample?'The sample quotation is ':'Your quotation is ')+q.currency+' '+Number(q.selling).toFixed(2)+'.'
}
export function trackingAnswer(s,topics,quote){
 const days=n=>n+' day'+(n===1?'':'s')
 const done=s.status==='Delivered'
 const facts={
 quotation:quoteAnswer(quote),
 summary:spokenUpdate(s),
 status:'Shipment status is '+s.status+'.',
 location:s.last_location?'Last reported in '+s.last_location+'.':'There is no location scan on file.',
 origin:'The shipment starts in '+s.origin+'.',
 destination:'The destination is '+s.destination+'.',
 eta:done?(s.delivered_on?'Delivered on '+s.delivered_on+'.':'Delivered. The actual date is unavailable.'):s.overdue?'The previous estimate has passed. A new arrival date is pending.':s.eta?'Estimated arrival is '+s.eta+'.':'No current arrival estimate is recorded.',
 departure:s.departed_on?'The shipment departed on '+s.departed_on+'.':'No departure date has been confirmed.',
 duration:s.transit_days==null?'Total transit time is unconfirmed.':(done?'Total transit time was ':s.overdue?'The original estimate was ':'Estimated transit time is ')+days(s.transit_days)+'.',
 elapsed:s.elapsed_days==null?'Elapsed time is unconfirmed.':days(s.elapsed_days)+(s.elapsed_days===1?' has':' have')+' elapsed.',
 remaining:done?'It has been delivered.':s.remaining_days==null?'There is no current estimate.':s.remaining_days===0?'Arrival is estimated for today.':days(s.remaining_days)+' until estimated arrival.',
 history:s.events?.slice(0,5).map(v=>[v.recorded.slice(0,10),v.status,v.location].filter(Boolean).join(' · ')).join('\n')||'No earlier events recorded.',
 route:'From '+s.origin+' to '+s.destination+'.',mode:'The transport mode is '+s.mode+'.',
 updated:'Last updated '+new Date(s.updated_at).toUTCString()+'.',
 support:'Please raise a ticket so the team can check that for you.'}
 return [...new Set(topics)].map(t=>facts[t]).join(' ')
}
export async function trackingStep(path,body){
 const j=pending.get(body.id)
 ensure(j,'Tracking request expired.',410)
 if(path==='tracking-context'){
 j.record=await shipmentFacts(j)
 if(!j.record){j.denied=true;return {chat:false}}
 if(!j.question){j.result=j.record;return {chat:false}}
 return {chat:true,question:j.question,priorQuestions:j.history,shipment:{...j.record,events:undefined},fields}
 }
 ensure(j.record&&body.model===process.env.OLLAMA_MODEL,'Model unavailable.',503)
 const topics=z.array(z.enum(fields)).min(1).max(fields.length).parse(JSON.parse(body.plan).topics)
 const quote=topics.includes('quotation')?await issuedQuote(j.reference):null
 j.result={reply:trackingAnswer(j.record,topics,quote),model:body.model,record:j.record}
 return {ok:true}
}
async function execute(job){
 const id=randomUUID()
 ensure(pending.size<8,'Tracking is busy. Please retry.',429)
 pending.set(id,job)
 try{
 const r=await fetch(process.env.N8N_URL+'/webhook/cargoloom-tracking',{method:'POST',headers:{'Content-Type':'application/json','X-Freight-Key':process.env.FLOW_KEY},body:JSON.stringify({id}),signal:AbortSignal.timeout(job.question?100000:15000)})
 await r.text()
 }catch{}finally{pending.delete(id)}
 ensure(!job.denied,'No shipment found. Check the shipment number.',404)
 ensure(job.result,'The tracking agent is offline. Please try again later.',503)
 return job.result
}
export async function lookupShipment(reference){
 const snapshot=await execute({reference:number.parse(reference)})
 return snapshot
}
export function chatRoute(app){
 app.post('/api/public/chat',async(req,res)=>res.json(await execute(input.parse(req.body))))
 app.post('/api/public/voice',async(req,res)=>{
 const s=await lookupShipment(req.body.reference)
 const amount=quoteAnswer(await issuedQuote(s.reference))
 const summary=[amount,spokenUpdate(s),s.mode+' freight.'].join(' ')
 res.json({summary:summary.slice(0,650)})
 })
}
// Speak only approved fields from a successful, unique n8n lookup.
export function spokenUpdate(s) {
 const day = value => {
  if (!value) return ''
  const date=new Date(value)
  return Number.isNaN(+date)?'':date.toLocaleDateString('en-US',{timeZone:'UTC',month:'long',day:'numeric',year:'numeric'})
 }
 const days = n => n+' day'+(n===1?'':'s')
 const done=s.status==='Delivered'
 const arrival=done ? (s.delivered_on?'Delivered on '+day(s.delivered_on)+'.':'The delivery date is unconfirmed.')
   : s.overdue ? 'The original arrival estimate has passed. A new date is pending.'
   : s.eta ? 'Estimated arrival is '+day(s.eta)+'.':'An arrival estimate is pending.'
 const route=s.origin&&s.destination?'From '+s.origin+' to '+s.destination+'. ':' '
 return [
  route+'Status, '+s.status+'.',
  s.last_location?'It was last reported in '+s.last_location+(day(s.location_at)?' on '+day(s.location_at):'')+'.':'No location scan is available yet.',
  s.departed_on?'Departure date, '+day(s.departed_on)+'.':'The departure date is unconfirmed.',
  arrival,
  s.transit_days!=null&&!s.overdue?(done?'Total transit time was ':'Estimated transit time is ')+days(s.transit_days)+'.':'',
  !done&&s.elapsed_days!=null?days(s.elapsed_days)+(s.elapsed_days===1?' has':' have')+' elapsed.':'',
  !done&&!s.overdue&&s.remaining_days!=null?(s.remaining_days===0?'Arrival is expected today.':days(s.remaining_days)+' until estimated arrival.'):''
 ].filter(Boolean).join(' ')
}
