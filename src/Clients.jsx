import React,{useState,useRef,useEffect} from 'react'
import {Voice} from './Voice'
import {Send, Ticket, Volume2} from 'lucide-react'
import './clients.css'
export function ClientHelp({submit,data}){
 const [ref,setRef]=useState(''),[err,error]=useState(''),[busy,setBusy]=useState(false)
 const token=useRef(crypto.randomUUID())
 async function send(e){e.preventDefault();setBusy(true);error('')
 try{let r=await submit('ticket',{key:token.current,...Object.fromEntries(new FormData(e.currentTarget))});setRef(r.reference)}
 catch(e){error(e.message)}finally{setBusy(false)}}
 return <section className="wrap clientHelp" id="contact"><div><div className="overline">Client support</div><h2>How can we help?</h2><p>No account needed. Send a message and keep your ticket number for follow-up.</p></div>
 {ref?<div role="status"><strong>Ticket received · {ref}</strong><p>Our team can now review your request.</p><button onClick={()=>{token.current=crypto.randomUUID();setRef('')}}>New request →</button></div>:
 <form onSubmit={send} className="helpGrid"><label>Name<input name="contact" required maxLength="120"/></label><label>Email<input type="email" name="email" defaultValue={data?.email} required/></label>
 <label>Topic<select name="category" defaultValue={data?.shipment?"Tracking":"Contact"}>{['Contact','Tracking','Login help','Complaint','Documents'].map(x=><option key={x}>{x}</option>)}</select></label>
 <label>Shipment reference (optional)<input name="shipment" defaultValue={data?.shipment} maxLength="80"/></label>
 <label className="wide">Message<textarea required name="message" rows="3" minLength="3" maxLength="2500" placeholder="What do you need help with?"/></label>
 <label className="wide"><input type="checkbox" name="consent" value="yes" required/> Send me a confirmation by email.</label>
 {err&&<p className="wide" role="alert">{err}</p>}<button disabled={busy} className="flow-cta">{busy?'Saving…':'Raise ticket →'}</button></form>}</section>
}
export function Chat({shipment:s,help,update,audio,localCall,askRef}){
 const [lines,set]=useState([])
 const [query,write]=useState('')
 const [waiting,wait]=useState(false),[engine,setEngine]=useState('')
 const request=useRef(null)
 useEffect(()=>{
   if(s.openingQuestion)ask(s.openingQuestion,s.openingSignal)
   return ()=>{askRef.current=null;request.current?.abort();request.current=null}
 },[])
 askRef.current=ask
 async function ask(question,signal){
 question=question.trim()
 if(!question||waiting||request.current||signal?.aborted)return
 write('')
 wait(true)
 const controller=new AbortController()
 request.current=controller
 const abort=()=>controller.abort()
 signal?.addEventListener('abort',abort,{once:true})
 audio.stop()
 try{
 const r=await fetch('/api/public/chat',{signal:controller.signal,method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({reference:s.reference,question,history:lines.slice(-4).map(x=>x[0])})})
 const data=await r.json()
 if(!r.ok)throw Error(data.error)
 if(controller.signal.aborted||data.record?.reference!==s.reference)return
 if(s.updated_at && data.record.updated_at<s.updated_at)throw Error('Refresh to see the latest update.')
 update(data.record)
 audio.play(data.reply)
 setEngine(data.model)
 set(old=>[...old,[question,data.reply]])
 }catch(err){if(controller.signal.aborted)return;setEngine('');set(old=>[...old,[question,err.message||'Agent unavailable']])}finally{signal?.removeEventListener('abort',abort);if(request.current===controller){request.current=null;wait(false)}}
 }
 return <div className="freightHelp"><div className="clientChat"><h3>Shipment assistant</h3><small>{waiting?'Checking your shipment with local Qwen…':engine?'n8n · '+engine+' · Local AI':'Ask a question to hear just that answer.'}</small><div className="quickTopics">{["What’s my quotation?",'Where is it now?','Where is it going?','When will it arrive?','How long is the journey?'].map(q=><button key={q} type="button" disabled={waiting} onClick={()=>ask(q)}>{q}</button>)}</div>

 <div aria-live="polite">{lines.map(([q,a],i)=><div key={i}><strong>{q}</strong><p>{a}</p>{audio.supported&&<button type="button" className="replayAnswer" onClick={()=>audio.play(a,null,true)}><Volume2 size={14}/> Replay answer</button>}</div>)}</div>
 <form className="askLine" onSubmit={e=>{e.preventDefault();ask(query)}}><input value={query} onChange={e=>write(e.target.value)} name="question" aria-label="Tracking question" placeholder="Where is my shipment?" required maxLength="300"/><button aria-label="Send" disabled={waiting}>{waiting?'…':<Send size={17}/>}</button></form>
 <button type="button" onClick={help}><Ticket size={16}/> Raise ticket</button></div>
 <Voice shipment={s} audio={audio} localCall={localCall}/></div>
}
