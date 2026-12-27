import {isOwnMailbox} from './mailbox.js'
import {z} from 'zod'
import {one,live,demo} from './db.js'
import {ensure} from './actions.js'
import {ask} from './ai.js'
import {randomUUID} from 'node:crypto'
const line=z.string().trim().min(1).max(120).regex(/^[^\r\n\0]+$/)
const form=z.object({key:z.uuid(),contact:line,email:z.email().max(254).toLowerCase(),phone:z.string().trim().max(40).default(''),category:z.enum(['Contact','Tracking','Callback','Login help','Complaint','Documents']),message:z.string().trim().min(3).max(2500),shipment:z.string().trim().max(80).default(''),consent:z.literal('yes')})
export async function register(data,ref='TKT-'+randomUUID().slice(0,8).toUpperCase()){
 const t=await one(live,`INSERT INTO client_tickets(id,ref,data) VALUES($1,$2,$3) ON CONFLICT(id) DO NOTHING RETURNING *`,[data.key,ref,data])
 if(!t){
 const old=await one(live,'SELECT ref,data FROM client_tickets WHERE id=$1',[data.key])
 ensure(old?.data.email===data.email,'Request already recorded',409);return old.ref}
 run(t.id).catch(()=>{})
 return ref
}
async function run(id){
 await fetch(process.env.N8N_URL+'/webhook/flow-client-ticket-27',{method:'POST',headers:{'X-Freight-Key':process.env.FLOW_KEY,'Content-Type':'application/json'},body:JSON.stringify({id}),signal:AbortSignal.timeout(180000)})
}
export function guest(app){
 app.post('/api/public/ticket',async(req,res)=>{
 const a=form.parse(req.body)
 ensure(a.category!=='Callback'||/^\+[1-9]\d{6,14}$/.test(a.phone),'Include country code, e.g. +14155550123.',400)
 res.json({reference:await register(a)})})
}
export function staff(app){
 app.post('/api/ticket-state',async(req,res)=>{
 ensure(!demo(),'Switch to Live workspace.',403)
 const {id,state}=z.object({id:z.uuid(),state:z.enum(['Open','In progress','Resolved'])}).parse(req.body)
 await live.query('UPDATE client_tickets SET state=$2,staff=$3 WHERE id=$1',[id,state,req.user.name])
 res.json({ok:true})})
}
const shape=z.object({priority:z.enum(['Normal','Urgent']),summary:z.string().max(450),next:z.string().max(450),draft:z.string().max(1200)})
export async function handle(path,body){
 const id=z.uuid().parse(body.id)
 const t=await one(live,'SELECT * FROM client_tickets WHERE id=$1',[id])
 ensure(t,'Unknown ticket',404)
 const a=t.data
 const test=a.email.endsWith('.invalid')||a.email.endsWith('@example.com')||a.email.endsWith('@example.org')||a.email.endsWith('@example.net')
 if(path==='ticket-start'){
 const selfTest=a.company==='CargoLoom LIVE TEST'&&isOwnMailbox(a.email)
 const send=!selfTest&&!test&&process.env.ENABLE_GMAIL_SEND==='true'
 const row=await one(live,"UPDATE client_tickets SET started=now(),mail=$2 WHERE id=$1 AND started IS NULL RETURNING id",[id,selfTest?'Self-test blocked':test?'Test only':send?'Check Gmail Sent':'Disabled'])
 ensure(row,'Already claimed',409)
 return {id,reference:t.ref,recipient:send?a.email:null}
 }
 if(path==='ticket-mail'){
 if(/^[a-f0-9]{10,40}$/i.test(body.receipt))await live.query("UPDATE client_tickets SET mail=$2 WHERE id=$1 AND mail='Check Gmail Sent'",[id,'Sent · '+body.receipt])
 }else if(path==='ticket-ai'){
 const {contact,email,phone,key,consent,...info}=a
 let out
 try{out={...await ask('triage',info,shape),engine:process.env.OLLAMA_MODEL}}
 catch{out={priority:/delay|hold|urgent/i.test(JSON.stringify(info))?'Urgent':'Normal',summary:a.message||a.cargo,next:'Verify details with the client',draft:'Thank you for your request. Our team will review the details.',engine:'Template'}}
 await live.query('UPDATE client_tickets SET analysis=$2 WHERE id=$1',[id,out])
 }
 return {id}
}
