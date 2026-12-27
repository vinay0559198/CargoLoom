import {SpeechInput,TrackingAudio,useTrackingAudio} from './Voice'
import {ClientHelp,Chat} from './Clients'
import {Journey} from './Journey'
import {ArrowDown,ArrowLeft,ChevronRight,Package,Headphones,MapPin,UserRound,RefreshCw,Ticket,MessagesSquare,Sparkles,FileCheck2,Send,MailCheck,Globe2,CircleHelp,Calculator,Plus,Minus,Navigation,ArrowLeftRight} from 'lucide-react'
import React, { useState, useEffect, useRef } from 'react'
import {
  ArrowUpRight,
  ArrowRight,
  Box,
  ChevronDown,
  Check,
  Ship,
  Plane,
  Truck,
  TrainFront,
  Mail,
  Menu,
  X,
  ScanLine,
  PackageSearch,
  Loader2,
} from 'lucide-react'
import './portal.css'
const modes = [
  ['Ocean', Ship, 'Container loads and shared space for overseas shipments.'],
  ['Air', Plane, 'Priority transport for urgent and high-value cargo.'],
  ['Road', Truck, 'Flexible pickup and delivery by truck, from door to door.'],
  ['Rail', TrainFront, 'Long-distance inland transport for larger loads.'],
]
const faqs = [
  [
    'How do I request a freight quote?',
    'Choose Get a quote and tell us what you’re shipping, where it starts and where it needs to go. Include a pickup date, weight and package dimensions if you have them. Keep the enquiry number shown after submission.',
  ],
  [
    'Where can I find my shipment number?',
    'Enter the shipment number from your booking confirmation. An enquiry number identifies a quote request and cannot be used to track cargo.',
  ],
  [
    'How current is my tracking information?',
    'Tracking shows the last update recorded by the operations team. The arrival date is an estimate. A location appears only when one has been reported.',
  ],
  [
    'Do I need an account?',
    'Anyone can request a quote and track a booking using its shipment number. Sign in to access your team’s operations workspace.',
  ],
]
async function submit(path, fields) {
  const response = await fetch('/api/public/' + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(fields),
  })
  const data = await response.json()
  if (!response.ok) throw Error(data.error || 'Please check the details and try again.')
  return data
}
export function Logo() {
  return (
    <a
      className="flow-logo"
      href="#welcome"
      aria-label="CargoLoom home"
      onClick={() => window.scrollTo(0, 0)}
    >
      <img alt="" src="/brand.svg" />
      CargoLoom
    </a>
  )
}
const timestamp=()=>new Date().toLocaleTimeString([],{hour:'2-digit',minute:'2-digit',second:'2-digit'})
const goTo=id=>document.getElementById(id)?.scrollIntoView({behavior:'smooth',block:'start'})
function Quote({start,close}){
 const dialog=useRef(),[step,setStep]=useState(0),[key]=useState(()=>crypto.randomUUID()),[busy,lock]=useState(false),[msg,warn]=useState(''),[sent,done]=useState(null)
 const [form,change]=useState({mode:start.mode||'Ocean',origin:start.origin||'',destination:start.destination||'',weight:start.weight||'',from:'',to:'',cargo:'',contact:'',email:'',dimensions:'',pickup:'',company:'',documents:'',notes:'',phone:''})
 useEffect(()=>{const d=dialog.current;d.showModal();return()=>d.close()},[])
 const field=(k,title,eg='',type='text',req=true)=><label>{title}<input value={form[k]} onChange={e=>change({...form,[k]:['to','from'].includes(k)?e.target.value.toUpperCase():e.target.value})} required={req} type={type} name={k} placeholder={eg} maxLength={['to','from'].includes(k)?2:k==='phone'?40:120} min={type==='date'?new Date().toISOString().slice(0,10):undefined} pattern={['to','from'].includes(k)?'[A-Z]{2}':k==='weight'?'[0-9]+([.][0-9]+)?[ ]*([kK][gG][sS]?)?':undefined} /></label>
 async function next(e){
 e.preventDefault();warn('')
 if(step===1&&!(parseFloat(form.weight)>0&&parseFloat(form.weight)<=10000000)){warn('Enter a positive weight up to 10,000,000 kg.');return}
 if(step<2){setStep(step+1);return}
 lock(true)
 try{done(await submit('enquiry',{key,...form,weight:/^\d+(?:[.]\d+)?$/.test(form.weight.trim())?form.weight.trim()+' kg':form.weight,consent:'yes'}))}
 catch(err){warn(err.message)}finally{lock(false)}
 }
 return <dialog ref={dialog} className="enquiry-box" onCancel={e=>{e.preventDefault();if(!busy)close()}} aria-labelledby="qt-title">
 <button type="button" className="p-close" onClick={close} disabled={busy} aria-label="Close"><X size={19}/></button>
 {sent?<div className="receipt"><MailCheck size={38}/><h2 id="qt-title">Request received</h2><strong>{sent.reference}</strong><p>Keep this reference to check your request. A shipment number is issued separately after booking.</p><button className="flow-cta" onClick={close}>Done</button></div>:
 <form onSubmit={next}><span className="eyebrow">Request a quote · {step+1} / 3</span>
 <h2 id="qt-title">{['Choose your route','Describe your cargo','Confirm your request'][step]}</h2>
 <div className="progressBar">{[0,1,2].map(n=><i key={n} className={n<=step?'active':''}/>)}</div>
 {step===0&&<><div className="modebar">{modes.map(([m,I])=><button type="button" className={form.mode===m?'chosen':''} onClick={()=>change({...form,mode:m})} key={m}><I size={21}/>{m}</button>)}</div>
 <div className="form-grid">{field('origin','Origin','City or port')}{field('destination','Destination','City or port')}{field('from','Origin country code','IN')}{field('to','Destination country code','AE')}</div><p>Use two-letter country codes. These help our team identify your route in MiLog.</p></>}
 {step===1&&<><div className="form-grid">{field('cargo','Goods and quantity','5 cartons of textiles')}{field('weight','Gross weight in kg','100 kg')}{field('dimensions','Dimensions with units','L × W × H','text',false)}{field('pickup','Pickup date','','date',false)}</div>{field('documents','Documents available','Invoice, packing list…','text',false)}<label>Handling requirements<textarea rows="2" maxLength="2500" value={form.notes} onChange={e=>change({...form,notes:e.target.value})}/></label></>}
 {step===2&&<><div className="laneSummary"><b>{form.origin} ({form.from}) → {form.destination} ({form.to})</b><br/>{form.mode} freight · {form.cargo} {form.weight}</div><div className="form-grid">{field('contact','Full name','Your name')}{field('email','Email','you@company.com','email')}{field('company','Company (optional)','','text',false)}{field('phone','Phone (optional)','Include country code','tel',false)}</div>
 <label className="consent"><input type="checkbox" required/> Email my confirmation and share my contact information, shipment details and quotation PDF with MiLog.</label></>}
 {msg&&<p className="p-error" role="alert">{msg}</p>}
 <div className="quoteNav">{step>0&&<button type="button" disabled={busy} onClick={()=>{setStep(step-1);warn('')}}><ArrowLeft size={16}/> Back</button>}<button type="submit" className="flow-cta" disabled={busy}>{busy?'Sending…':step===2?'Submit request':'Continue'}<ArrowRight size={18}/></button></div></form>}
 </dialog>
}
function Lookup({tab,select,quote,support}){
 const [tracking,record]=useState(null),[ticket,save]=useState(null),[busy,lock]=useState(false),[issue,warn]=useState(''),[stamp,update]=useState('')
 const [ref,refSet]=useState(''),[email,emailSet]=useState(''),[from,setFrom]=useState(''),[to,setTo]=useState('')
 const audio=useTrackingAudio()
 const lookupVersion=useRef(0),askRef=useRef(null),endCall=useRef(null)
 const [inCall,setCall]=useState(false)
 const isTicket=tab===2,isQuote=tab===1
 const result=isTicket?ticket:tracking
 useEffect(()=>{
   audio.stop();warn('');update('');refSet('');record(null);save(null);lock(false)
   return ()=>{lookupVersion.current++;audio.stop()}
 },[tab])
 async function lookup(code,address,question='',signal){
 const version=++lookupVersion.current
 warn('');lock(true);audio.stop()
 try{
   const value=isTicket?await submit('ticket-status',{ref:code.trim(),email:address.trim()}):await submit('track',{reference:code.trim()})
   if(lookupVersion.current!==version||signal?.aborted)return
   if(isTicket)save(value)
   else {
     if(value.reference!==code.trim().toUpperCase())throw Error('Check your shipment number.')
     record({...value,openingQuestion:question,openingSignal:signal})
   }
   update(timestamp())
 }catch(e){
   if(lookupVersion.current!==version||signal?.aborted)return
   warn(e.message);record(null);save(null)
   if(!isTicket&&signal)audio.play('I could not verify this shipment. Please check the number and try again.')
 }finally{if(lookupVersion.current===version)lock(false)}
 }
 function clear(){endCall.current?.();lookupVersion.current++;audio.stop();lock(false);record(null);save(null);warn('');update('')}

 return <section className="lookup wrap" id="tracking">
 <div className="switches">{[[Package,'Track shipment'],[Calculator,'Get a quote'],[Ticket,'Ticket status']].map(([I,label],i)=><button type="button" key={i} disabled={busy} aria-pressed={tab===i} onClick={()=>select(i)}><I size={18}/>{label}</button>)}
 {tab===2?<button className="try" onClick={()=>support()}>Raise ticket <Plus size={15}/></button>:null}</div>
 {isQuote?<form className="lookupRow" onSubmit={e=>{e.preventDefault();quote({origin:from,destination:to})}}>
 <label><MapPin/><input required placeholder="Origin city or port" aria-label="Origin city or port" value={from} maxLength="120" onChange={e=>setFrom(e.target.value)}/></label>
 <label><Navigation/><input required placeholder="Destination city or port" aria-label="Destination city or port" value={to} maxLength="120" onChange={e=>setTo(e.target.value)}/></label>
 <button className="flow-cta">Continue <ArrowRight size={18}/></button>
 </form>:<form className={isTicket?"lookupRow":"lookupRow onlyNumber"} onSubmit={e=>{e.preventDefault();lookup(ref,email)}}>
 <label><ScanLine/><input id="ref" required disabled={busy} placeholder={isTicket?'Ticket or enquiry number':'Enter your shipment number'} aria-label={isTicket?'Ticket number':'Shipment number'} value={ref} maxLength="90" onChange={e=>{clear();refSet(e.target.value)}}/></label>
 {isTicket&&<label><Mail/><input type="email" required disabled={busy} placeholder="Email used for your request" aria-label="Ticket email" value={email} onChange={e=>{clear();emailSet(e.target.value)}}/></label>}
 <button className="flow-cta" disabled={busy}>{busy?'Checking…':result?'Refresh':isTicket?'Check status':'Track shipment'} {busy?<Loader2 className="spin" size={18}/>:result?<RefreshCw size={18}/>:<ArrowRight size={18}/>}</button></form>}
  {tab===0&&<div className="trackingSound">
    <SpeechInput shipment={tracking} disabled={busy||audio.inBolna} live={inCall} setLive={setCall}
      audio={audio} ask={(question,signal)=>askRef.current?.(question,signal)} endRef={endCall}
      onNumber={(code,question,signal)=>{refSet(code);return lookup(code,null,question,signal)}}/>
    <TrackingAudio audio={audio} shipment={tracking} disabled={busy}/>
 </div>}
 {issue&&<p role="alert"  className="p-error">{issue} <button onClick={()=>support()}>Contact support →</button></p>}
 {result&&!isQuote&&<div className="resultHead"><span>Last checked {stamp}</span><button onClick={()=>{clear();refSet('');emailSet('')}}>Clear <X size={15}/></button></div>}
 {ticket&&isTicket&&<div className="ticketStatus" role="status"><Ticket/><strong>{ticket.ref}</strong><span>{ticket.category} · {new Date(ticket.created).toLocaleDateString()}</span><b>{ticket.state}</b></div>}
 {tracking&&tab===0&&<div className="trackingResult"><Journey key={'route-'+tracking.reference} s={tracking}/><Chat key={'chat-'+tracking.reference} audio={audio} localCall={inCall} askRef={askRef} shipment={tracking} update={fresh=>{record(old=>old?.reference===fresh.reference&&(!old.updated_at||old.updated_at<=fresh.updated_at)?{...old,...fresh}:old);update(timestamp())}} help={()=>support(tracking)}/></div>}
 </section>
}
const answers={
 tracking:['Enter your shipment number to see the route, dates, transit time and latest scan.','Track shipment'],
 quote:['Tell us your origin, destination and cargo. Our freight team will review the route and confirm the price.','Request a quote'],
 ticket:['Send a message to operations. You’ll get a ticket number to follow the response.','Raise a ticket'],
 ticket_status:['Use the reference from your confirmation email and the address you submitted.','Check ticket'],
 documents:['Common documents include the commercial invoice, packing list and transport document. Ask the team to confirm the requirements for your route.','Ask about documents'],
 voice:['Select Track by voice and say the digits, then ask about the quotation, route or timing. The microphone stays on until you end the call. Choose Call CargoLoom for Bolna.','Open tracking'],
 signin:['Staff can sign in with their work email. Clients can track or request a quote without an account.','Staff sign in'],
 other:['I can guide you through quotes, tracking, paperwork or a support request.','Contact support']
}
function Assistant({act,close}){
 const [chat,set]=useState([]),[wait,working]=useState(false)
 const end=useRef()
 useEffect(()=>{end.current?.scrollIntoView({block:'nearest'})},[chat,wait])
 async function send(question){
 if(!question.trim()||wait)return
 working(true)
 try{const {action}=await submit('guide',{text:question});set(old=>[...old,{question,action}])}
 catch{set(old=>[...old,{question,action:'other',error:true}])}finally{working(false)}
 }
 return <section className="concierge" aria-label="CargoLoom assistant"><div className="assistantTop"><Sparkles size={20}/><b>CargoLoom assistant</b><button aria-label="Close assistant" onClick={close}><X size={20}/></button></div>
 <div className="chatLog"><p>Hi, how can I help with your freight today?</p>{[['Track a shipment','tracking'],['Get a freight quote','quote'],['Raise a ticket','ticket']].map(([t,k])=><button key={k} onClick={()=>act(k)}>{t} <ChevronRight size={14}/></button>)}
 {chat.map(({question,action,error},i)=><React.Fragment key={i}><p className="fromMe">{question}</p><p>{error?'Local AI is unavailable. Choose a shortcut or contact support.':answers[action][0]}</p><button onClick={()=>act(action)}>{answers[action][1]} <ArrowRight size={16}/></button></React.Fragment>)}
 {wait&&<p>Checking with local Qwen…</p>}<div ref={end}/></div>
 <form onSubmit={e=>{e.preventDefault();send(e.target.message.value);e.target.reset()}}><input placeholder="Ask a freight question…" aria-label="Ask a freight question" maxLength="350" name="message" required/><button aria-label="Send question" disabled={wait}><Send size={18}/></button></form></section>
}
export default function Portal(){
 const [tab,select]=useState(0),[quote,open]=useState(null),[menu,toggle]=useState(false),[assistant,chat]=useState(false),[hero,slide]=useState(0),[help,setHelp]=useState(null)
 useEffect(()=>{if(location.search.includes('support=1'))goTo('contact')},[])
 function support(record){toggle(false);setHelp({shipment:record?.reference||'',email:record?.email||'',key:crypto.randomUUID()});goTo('contact')}
 function act(key){chat(false);toggle(false);if(key==='signin')location.hash='home';else if(key==='quote')open({});else if(['tracking','voice','ticket_status'].includes(key)){select(key==='ticket_status'?2:0);goTo('tracking')}else support()}
 const nav=(key)=>{toggle(false);if(key==='tracking')act('tracking');else goTo(key)}
 return <div className="portal">
 <header className="siteHeader"><div className="wrap"><Logo/><nav className={menu?'opened':''}>{[['Home','start'],['Services','services'],['Tracking','tracking'],['Support','contact'],['FAQ','questions']].map(([l,id])=><button onClick={()=>nav(id)} key={id}>{l}</button>)}</nav>
 <a className="staffLogin" href="#home"><UserRound size={17}/> Sign in</a><button className="menuBt" aria-label="Menu" aria-expanded={menu} onClick={()=>toggle(!menu)}>{menu?<X/>:<Menu/>}</button></div></header>
 <section className={'hero h'+hero} id="start">
 <div className="wrap heroBody">
 <div className="kicker"><i/> Global freight forwarding</div>
 <h1>Move freight.<br/>Stay in control<span>.</span></h1>
 <p>Get a quote, track your shipment and connect with our team across air, ocean, road and rail.</p>
 <div className="heroActions"><button className="flow-cta" onClick={()=>open({})}>Get a quote <ArrowUpRight size={18}/></button><button className="ghost" onClick={()=>chat(true)}><Sparkles size={18}/>Ask AI assistant</button></div>
 <div className="slides"><span>0{hero+1} <i><b style={{left:hero*50+'%'}}/></i> 02</span><button aria-label="Previous photo" onClick={()=>slide(1-hero)}><ArrowLeft size={18}/></button><button aria-label="Next photo" onClick={()=>slide(1-hero)}><ArrowRight size={18}/></button></div>
 </div></section>
 <Lookup tab={tab} select={select} support={support} quote={open}/>
 <section className="wrap services" id="services"><div className="eyebrow">Transport options</div><h2>Freight services</h2>
 <div className="serviceGrid">{modes.map(([m,I,desc],i)=><button key={m} onClick={()=>open({mode:m})} aria-label={'Get a quote for '+m+' freight'}><div className={'freightImage photo'+i}><div/></div><div className="serviceBody"><div><I size={21}/>{m} freight<ArrowUpRight size={19}/></div><p>{desc}</p></div></button>)}</div></section>
 <div className="helpbg"><ClientHelp key={help?.key} data={help} submit={submit}/></div>
 <section className="wrap questions" id="questions"><div><div className="eyebrow">Help centre</div><h2>Common questions</h2></div><div>{faqs.map(([q,a])=><details key={q}><summary>{q}<Plus size={19}/></summary><p>{a}</p></details>)}</div></section>
 <div className="siteFoot"><div className="wrap"><Logo/><button onClick={()=>nav('tracking')}>Track shipment</button><button onClick={()=>open({})}>Get a quote</button><button onClick={()=>act('ticket_status')}>Ticket status</button><a href="#home">Sign in ↗</a></div></div>
 {quote&&<Quote start={quote} close={()=>open(null)}/>}
 {assistant?<Assistant act={act} close={()=>chat(false)}/>:<button className="askFloat" onClick={()=>chat(true)} aria-label="Open AI assistant"><MessagesSquare size={24}/></button>}
 </div>
}
