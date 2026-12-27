// Only short-lived job IDs cross the webhook. The local inference request is built
// from an authenticated workspace snapshot, never from a client-supplied prompt.
import {z} from 'zod'
import {randomUUID} from 'node:crypto'
import {execFile} from 'node:child_process'
import {pool,one,all,workspace,demo,log,transaction} from './db.js'
import {ensure} from './actions.js'

const pending=new Map()
const env=process.env
const names=["brief", "documents", "quote", "shipment", "exception", "ticket", "guide"]
const short=z.string().max(200)
const schema=z.object({
 summary:z.string().max(600),priority:z.enum(['Normal','High','Urgent']),
 actions:z.array(short).max(5),gaps:z.array(short).max(6),draft:z.string().max(1000),
 fields:z.array(z.object({field:z.enum(['reference','origin','destination','mode','cargo','weight','dimensions','shipper','consignee','invoice','HS code','container','incoterms','ETA','pickup','AWB','bill of lading']),value:short})).max(16)
})
const guide=z.object({action:z.enum(['tracking','quote','documents','ticket','ticket_status','voice','signin','other'])})
const prompts=z.object({kind:z.enum(names.filter(k=>k!=='guide')),preview:z.boolean().default(false),source:z.enum(['enquiry','shipment','ticket','none']).default('none'),id:z.string().max(60).default(''),text:z.string().trim().max(12000).default(''),pdf:z.string().max(5600000).optional()})
const iso=d=>d.toISOString().slice(0,10)
async function briefing(){
 const row=await one(pool(),`SELECT
 (SELECT count(*)::int FROM shipments WHERE status<>'Delivered') AS active,
 (SELECT count(*)::int FROM tasks WHERE status='OPEN' AND due_at<now()) AS overdue,
 (SELECT count(*)::int FROM client_tickets WHERE state<>'Resolved') AS tickets,
 (SELECT count(*)::int FROM quotations WHERE status='PENDING') AS approvals,
 (SELECT count(*)::int FROM enquiries WHERE state<>'CLOSED' AND jsonb_array_length(missing)>0) AS incomplete`)
 const tasks=await all("SELECT title,priority,due_at FROM tasks WHERE status='OPEN' ORDER BY due_at LIMIT 10")
 const risk=await all("SELECT reference,status,eta FROM shipments WHERE status<>'Delivered' AND (status IN ('Customs','Delayed') OR eta<=current_date+2) ORDER BY eta LIMIT 12")
 const cases=await all("SELECT reference,priority,missing,state FROM enquiries WHERE state<>'CLOSED' ORDER BY (priority='Urgent') DESC,updated_at DESC LIMIT 10")
 const tickets=await all("SELECT ref,state,data->>'category' AS topic,analysis->>'priority' AS priority FROM client_tickets WHERE state<>'Resolved' ORDER BY created LIMIT 8")
 return {today:iso(new Date()),totals:row,tasks,risk,cases,tickets}
}
async function snapshot(a){
 if(a.kind==='brief')return briefing()
 let record
 if(a.source==='enquiry')record=await one(pool(),`SELECT reference,state,details,missing,priority,
 (SELECT left(body,3000) FROM emails WHERE enquiry_id=e.id AND direction='IN' ORDER BY id DESC LIMIT 1) AS message FROM enquiries e WHERE id::text=$1`,[a.id])
 if(a.source==='shipment')record=await one(pool(),'SELECT reference,status,mode,origin,destination,last_location,departed_on,delivered_on,eta,updated_at FROM shipments WHERE id::text=$1',[a.id])
 if(a.source==='ticket')record=await one(pool(),"SELECT ref AS reference,state,data-'email'-'key'-'phone'-'consent'-'contact'-'estimate' AS request FROM client_tickets WHERE id::text=$1",[a.id])
 if(a.source!=='none')ensure(record,'The record has changed. Refresh and select it again.',404)
 ensure(record||a.text,'Select a record or enter shipment details.',400)
 if(a.kind==='documents')ensure(a.text,'Upload a text PDF or paste the document.',400)
 return {record,notes:a.text}
}
function readPdf(base64){
 const buf=Buffer.from(base64,'base64')
 ensure(buf.length<=4*1024*1024 && buf.subarray(0,5).toString()==='%PDF-','Select a PDF up to 4 MB.',400)
 return new Promise((resolve,reject)=>{
 const child=execFile('pdftotext',['-f','1','-l','15','-layout','-','-'],{timeout:10000,maxBuffer:1024*1024},(err,stdout)=>{
 if(err||!stdout.trim())return reject(Object.assign(new Error('This PDF has no readable text. Paste the document text instead.'),{status:422}))
 resolve(stdout.replace(/\s+/g,' ').trim())})
 child.stdin.on('error',()=>{})
 child.stdin.end(buf)
 })
}
async function start(kind,context,user,source='none',recordId='',preview=false){
 const id=randomUUID(),job={preview,kind,context,user,source,recordId,sample:demo()}
 const db=pool()
 const {notes,text,...evidence}=context
 await db.query('DELETE FROM agent_snapshots WHERE expires<=now()')
 await db.query('INSERT INTO agent_snapshots(id,kind,evidence) VALUES ($1,$2,$3)',[id,kind,evidence])
 const expire=()=>{
   pending.delete(id)
   clearTimeout(job.expiry)
   return db.query('DELETE FROM agent_snapshots WHERE id=$1',[id]).catch(()=>{})
 }
 pending.set(id,job)
 job.expire=expire
 job.expiry=setTimeout(expire,155000).unref()
 return id
}
function contextFor(id){
 const j=pending.get(id)
 ensure(j,'Run expired.',410)
 return {id,kind:j.kind,context:j.context,format:z.toJSONSchema(j.kind==='guide'?guide:schema)}
}
export function validatePlan(context,result){
 const p=schema.parse(result)
 const text=JSON.stringify(context).replace(/\s+/g,' ').toLowerCase()
 p.fields=p.fields.filter(x=>x.value.trim()&&text.includes(x.value.toLowerCase().replace(/\s+/g,' ')))
 // Structured record fields always win over omissions or conflicting model labels.
 const r=context.record
 if(r){
   const data=r.details||r.request||r
   const facts=new Map()
   for(const field of ['origin','destination','mode','cargo','weight','dimensions','pickup']){
     if(typeof data[field]==='string'&&data[field].trim())facts.set(field,data[field])
   }
   if(r.eta)facts.set('ETA',r.eta)
   if(r.status&&r.reference)facts.set('reference',r.reference)
   p.fields=[...Array.from(facts,([field,value])=>({field,value})),...p.fields.filter(x=>!facts.has(x.field)&&!(x.field==='reference'&&x.value===r.reference))].slice(0,16)
 }
 if(/customs hold|sanction|dangerous goods|hazmat|fraud|urgent|delayed/i.test(text))p.priority='Urgent'
 if(/customs|hs code|sanction|hazmat|dangerous goods/i.test(text))p.gaps.unshift('Qualified review required for customs or regulated cargo.')
 return p
}
export async function step(path,body){
 if(path==='agent-morning'){
 const id=await start('brief',await briefing(),null)
 return {id}
 }
 const id=z.uuid().parse(body.id)
 if(path==='agent-context'){
 const {context,...details}=contextFor(id)
 return {...details,material:{notes:context.notes,text:context.text}}
 }
 const job=pending.get(id)
 ensure(job&&!job.result&&body.model===env.OLLAMA_MODEL,'Invalid run or model.',409)
 let plan
 try{
   plan=typeof body.plan==='string'?JSON.parse(body.plan):body.plan
   ;(job.kind==='guide'?guide:schema).parse(plan)
 }catch{
   if(body.retry)throw Object.assign(new Error('Review could not be validated.'),{status:422})
   return {...contextFor(id),retry:true}
 }
 if(job.kind==='guide')job.result=guide.parse(plan)
 else await workspace(job.sample,async()=>{
 const output=validatePlan(job.context,plan)
 if(job.kind==='brief')output.totals=job.context.totals
 const ref=job.context.record?.reference||''
 if(job.preview){
 job.result={kind:job.kind,source:job.source,record_id:job.recordId,ref,model:body.model,output,created:new Date(),preview:true}
 return
 }
 job.result=await transaction(async c=>{
 const row=await one(c,'INSERT INTO agent_runs(kind,source,record_id,ref,actor,model,output) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *',[job.kind,job.source,job.recordId,ref,job.user,body.model,output])
 await log(c,job.user,'Agent review',job.kind+' · '+(ref||'Workspace'))
 return row})
 })
 if(job.user===null&&job.kind==='brief')await job.expire()
 return {ok:true}
}
async function run(id){
 const job=pending.get(id)
 try{
 const r=await fetch(env.N8N_URL+'/webhook/cargoloom-agents',{method:'POST',headers:{'Content-Type':'application/json','X-Freight-Key':env.FLOW_KEY},body:JSON.stringify({id}),signal:AbortSignal.timeout(140000)})
 await r.text()
 }catch{}finally{await job.expire()}
 ensure(job.result,'The agent could not complete this review. Check n8n and Ollama, then retry.',503)
 return job.result
}
export function guestAgent(app){
 app.post('/api/public/guide',async(req,res)=>{
 const text=z.string().trim().min(1).max(350).parse(req.body.text)
 ensure(pending.size<5,'The assistant is busy. Try again shortly.',429)
 res.json(await run(await start('guide',{text},null)))
 })
 app.post('/api/public/ticket-status',async(req,res)=>{
 const {ref,email}=z.object({ref:z.string().trim().toUpperCase().regex(/^(TKT|ENQ)-[A-F0-9]{8}$/),email:z.email().toLowerCase()}).parse(req.body)
 const t=await one(pool(),"SELECT ref,state,created,data->>'category' AS category FROM client_tickets WHERE ref=$1 AND data->>'email'=$2",[ref,email])
 ensure(t,'Check the ticket number and original email address.',404)
 res.json(t)
 })
}
export function staffAgent(app){
 app.post('/api/agents',async(req,res)=>{
 ensure(pending.size<8,'The assistant is busy. Try again shortly.',429)
 const a=prompts.parse(req.body)
 if(a.pdf){
 const text=await readPdf(a.pdf)
 ensure(text.length+a.text.length<16000,'Extracted text exceeds 16,000 characters. Paste the relevant pages instead.',400)
 a.text+='\n'+text
 }
 const ctx=await snapshot(a)
 res.json(await run(await start(a.kind,ctx,req.user.id,a.source,a.id,a.preview)))
 })
}
