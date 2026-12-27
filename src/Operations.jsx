import React,{useState,useRef} from 'react'
import {useApp,ago,Badge,Empty,overdue} from './shared'
import {ArrowRight,Ticket,ArrowUpRight,Sparkles,ClipboardList,FileCheck2,Calculator,Ship,TriangleAlert,MessageSquareText,RefreshCw,Copy,Clock,Workflow,Plus,Loader2} from 'lucide-react'
const agents={
 brief:['Daily briefing',ClipboardList,'Review overdue tasks, arrivals, exceptions and pending decisions. The daily report runs at 08:00 IST.'],
 documents:['Documents & customs',FileCheck2,'Compare an invoice, packing list or arrival notice with a record. Customs flags need qualified review.'],
 quote:['Quotation review',Calculator,'Find missing cargo details and prepare a request for verified charges.'],
 shipment:['Shipment preparation',Ship,'Extract booking details and check what is needed to create a shipment.'],
 exception:['Exception review',TriangleAlert,'Review a hold or delay and draft a factual customer update.'],
 ticket:['Client reply',MessageSquareText,'Triage a support request and prepare a reply for review.']
}
function Connections(){
 const {d,workflow}=useApp()
 return <div className="opsConnections"><i className={'status-dot '+(d.ai&&d.n8n?'on':'')}/>{d.ai&&d.n8n?d.model+' · Local':!d.n8n?'n8n offline':'Ollama unavailable'}<a href={workflow} target="_blank" rel="noreferrer"><Workflow size={16}/> Open n8n <ArrowUpRight size={15}/></a></div>
}
export function TopRefresh({checked}){
 const {reload,go,d}=useApp(),[waiting,set]=useState(false)
 return <div className="refreshControls">
 {checked&&<time aria-live="polite">Updated {checked.toLocaleTimeString()}</time>}
 <button className="btn" disabled={waiting} onClick={async()=>{set(true);try{await reload()}finally{set(false)}}}><RefreshCw size={15} className={waiting?'spin':''}/>{waiting?'Checking…':'Refresh'}</button>
 <button className="btn ticketCount" aria-label="Client tickets" onClick={()=>go('tickets')}><Ticket size={16}/>{d.tickets.filter(t=>t.state!=='Resolved').length}</button></div>
}
export function OpsHome(){
 const {d,go,show}=useApp()
 const cases=d.enquiries.filter(e=>['OPEN','REPLIED'].includes(e.state))
 const active=d.shipments.filter(s=>s.status!=='Delivered')
 const tickets=d.tickets.filter(t=>t.state!=='Resolved')
 const drafts=d.quotes.filter(q=>['SAMPLE','PENDING'].includes(q.status))
 const due=d.tasks.filter(overdue)
 const latest=d.runs.find(r=>r.kind==='brief')
 const queue=[
 ...active.filter(s=>['Delayed','Customs'].includes(s.status)).map(s=>[s.reference,s.status+' · '+s.origin+' → '+s.destination,'Urgent',()=>go('agents','exception:shipment:'+s.id)]),
 ...tickets.map(t=>[t.ref,t.data.category+' · '+t.data.contact,t.analysis?.priority||'Normal',()=>go('tickets',t.id)]),
 ...due.map(t=>['Overdue',t.title,'High',()=>show('task',t.id)]),
 ...cases.filter(e=>!drafts.some(q=>q.enquiry_id===e.id)).map(e=>[e.reference,e.missing.length?'Collect '+e.missing.join(', '):'Prepare quotation · '+e.contact,e.priority,()=>go('enquiries',e.id)]),
 ...drafts.map(q=>['Quotation',(q.rates.sample?'Sample PDF · ':'Review · ')+q.currency+' '+q.selling,'Normal',()=>go('enquiries',q.enquiry_id)])
 ].sort((a,b)=>['Urgent','High','Normal'].indexOf(a[2])-['Urgent','High','Normal'].indexOf(b[2]))
 return <section className="ops">
 <div className="opStats">{[['Active shipments',active.length,Ship,'ships'],['Open enquiries',cases.length,MessageSquareText,'enquiries'],['Open tickets',tickets.length,Ticket,'tickets'],['Quotes to review',drafts.length,Calculator,'quotes']].map(([label,n,I,key])=><button key={key} onClick={()=>go(key)}><I size={20}/><span>{label}</span><b>{n}</b><ArrowUpRight size={16}/></button>)}</div>
 <div className="opGrid"><div className="card opQueue"><header><h2>Needs attention</h2><button className="link" onClick={()=>go('exceptions')}>Issues · {d.exceptions.length}<ArrowRight size={14}/></button></header>
 {queue.length?queue.slice(0,4).map(([ref,title,priority,open],i)=><button key={i} onClick={open}><div className="truncate"><strong className="truncate">{title}</strong><small>{ref}</small></div><Badge value={priority}/><ArrowRight size={15}/></button>):<Empty icon={ClipboardList}>No urgent work or open requests</Empty>}</div>
 <div className="opFeature"><div><span><Sparkles size={18}/> Local AI</span><Connections/></div><h2>Freight operations assistant</h2>
 <p>{latest?.output.summary||'Start a daily briefing, check shipping documents or prepare a client reply.'}</p>
 <div><button onClick={()=>go('agents','brief')}>Daily briefing <ArrowRight size={16}/></button><button onClick={()=>go('agents','documents')}>Review documents</button></div></div></div></section>
}
function CopyText({text,label='Copy draft'}){
 const {flash}=useApp()
 return <button className="btn" onClick={()=>navigator.clipboard.writeText(text).then(()=>flash('Copied'),()=>flash('Select the text and copy it manually.',true))}><Copy/>{label}</button>
}
function Result({run:r}){
 const {go,d,show,manager}=useApp(),o=r.output
 const e=d.enquiries.find(v=>v.reference===r.ref)
 const ship=r.source==='shipment'?Number(r.record_id):null
 const info=Object.fromEntries(o.fields.map(x=>[x.field,x.value]))
 const msg=d.emails.find(m=>e&&m.enquiry_id===e.id&&m.direction==='IN')
 const booking=d.shipments.find(s=>s.booking_enquiry===e?.id)
 const draft={booking_enquiry:e?.id,origin:info.origin,destination:info.destination,mode:info.mode,...e?.details,customer:e?.contact,email:e?.email}
 return <article className="card opPanel opOutput">
 <div className="opRow"><h2>{agents[r.kind][0]}</h2><Badge value={o.priority}/></div>
 <small>{r.ref||'Workspace'} · {r.model} · {new Date(r.created).toLocaleString()} {r.preview?' · Preview':''}</small><p>{o.summary}</p>
 {o.totals&&<div className="opFields">{Object.entries(o.totals).map(([k,v])=><div key={k}>{k}<strong>{v}</strong></div>)}</div>}
 {!!o.fields.length&&<><h3>Extracted details</h3><div className="opFields">{o.fields.map(({field,value},i)=><div key={i}>{field}<strong>{value}</strong></div>)}</div></>}
 {!!o.gaps.length&&<div className="opWarning"><b>Check before proceeding</b>{o.gaps.map((g,i)=><p key={i}>{g}</p>)}</div>}
 {!!o.actions.length&&<><h3>Suggested tasks</h3>{o.actions.map((a,i)=><div className="opRow" key={i}><span>{a}</span><button className="link" onClick={()=>show('newTask',null,{title:(r.ref?r.ref+' · ':'')+a,shipment_id:ship,email_id:msg?.id})}><Plus size={14}/> Task</button></div>)}</>}
 {o.draft&&<><h3>Reply draft</h3><p className="opDraft">{o.draft}</p></>}
 <div className="opButtons">{o.draft&&<CopyText text={o.draft}/>}
 {r.kind==='shipment'&&!ship&&(e?e.owner_id===d.me.id:manager)&&<button className="btn primary" onClick={()=>show('newShip',booking?.id,booking||draft)}>{booking?'Review existing shipment':'Review shipment'}</button>}
 {r.kind==='shipment'&&o.fields.length>0&&<CopyText text={o.fields.map(x=>x.field+' · '+x.value).join('\n')} label="Copy booking details"/>}
 {e&&<button className="btn" onClick={()=>go('enquiries',e.id)}>Open enquiry <ArrowRight/></button>}
 {ship&&<button className="btn" onClick={()=>show('ship',ship)}>Open shipment</button>}
 {r.source==='ticket'&&<button className="btn" onClick={()=>go('tickets',r.record_id)}>Open ticket</button>}</div>
 </article>
}
function pdfData(file){
 if(!file)return undefined
 if(file.size>4194304)throw Error('Select a PDF under 4 MB.')
 return new Promise((resolve,reject)=>{
 const reader=new FileReader()
 reader.onload=()=>resolve(reader.result.split(',')[1])
 reader.onerror=()=>reject(Error('Unable to read the PDF.'))
 reader.readAsDataURL(file)
 })
}
export function AgentDesk(){
 const {d,api,filter,reload}=useApp()
 const [k,source,id]=String(filter).split(':')
 const [kind,choose]=useState(agents[k]?k:'brief'),[ref,link]=useState(id?source+':'+id:'none'),[text,write]=useState(''),[preview,skip]=useState(false)
 const [pending,wait]=useState(false),[error,warn]=useState(''),[result,set]=useState(null),file=useRef()
 const [name,Icon,description]=agents[kind]
 const brief=kind==='brief'
 async function submit(ev){
 ev.preventDefault();warn('');wait(true);set(null)
 try{
 const [source,id]=(brief?'none':ref).split(':')
 const pdf=await pdfData(file.current?.files?.[0])
 const response=await api('agents',{kind,source,id,preview,text:brief?'':text,pdf})
 set(response)
 if(!preview)await reload()
 }catch(e){warn(e.message)}finally{wait(false)}
 }
 return <section className="ops">
 <div className="agentHead"><span>Run a review on local data</span><Connections/></div>
 <div className="agentLayout">
 <div className="agentList">
 {Object.entries(agents).map(([key,[title,I]])=><button key={key} disabled={pending} aria-pressed={key===kind} onClick={()=>{choose(key);set(null);warn('')}}><I size={18}/>{title}</button>)}</div>
 <div className="opStack"><form className="card opPanel" onSubmit={submit}>
 <h2><Icon size={20}/>{name}</h2><p>{description}</p>
 {!brief&&<>
 <label>Linked record<select value={ref} onChange={e=>link(e.target.value)}>
 <option value="none">Use only the details below</option>
 {Object.entries({enquiry:d.enquiries,shipment:d.shipments,ticket:d.tickets}).map(([key,list])=><optgroup key={key} label={key[0].toUpperCase()+key.slice(1)+' records'}>{list.map(r=><option key={r.id} value={key+':'+r.id}>{r.ref||r.reference} · {r.contact||r.customer||r.data?.category}</option>)}</optgroup>)}</select></label>
 <label>Details or document text<textarea rows={5} maxLength={12000} value={text} placeholder="Paste a message, shipment update or invoice…" onChange={e=>write(e.target.value)}/></label>
 <label>Attach a text PDF · 4 MB maximum, first 15 pages<input type="file" ref={file} accept="application/pdf"/></label></>}
 <div className="opRow"><label className="opCheck"><input type="checkbox" checked={preview} onChange={e=>skip(e.target.checked)}/>Preview without saving</label>
 <button className="btn primary" type="submit" disabled={pending}>{pending?<Loader2 className="spin"/>:<Sparkles/>}{pending?'Running in n8n…':'Run agent'}</button></div>
 {error&&<p role="alert" className="danger">{error}</p>}
 <small>Review suggestions before acting. Running an agent here never sends a message.</small>
 </form>
 {result&&<Result run={result}/>}
 </div>
 <div className="card pastRuns"><header><h2>Recent reviews</h2><Clock size={16}/></header>
 {d.runs.length?d.runs.map(r=><button disabled={pending} key={r.id} onClick={()=>{choose(r.kind);write('');if(file.current)file.current.value='';link(r.record_id?r.source+':'+r.record_id:'none');set(r);warn('')}}><strong>{agents[r.kind]?.[0]}</strong><small>{r.ref||'Workspace'} · {ago(r.created)}</small></button>):<p>Saved reviews will appear here.</p>}</div>
 </div></section>
}
export function TicketsPage(){
 const {d,go,act,busy,filter,mode}=useApp()
 const [status,setStatus]=useState(filter?'All':'Active'),[q,search]=useState(''),[selected,view]=useState(filter)
 const items=d.tickets.filter(t=>(status==='All'||(status==='Active'?t.state!=='Resolved':status===t.state))&&[t.ref,t.data.email,t.data.shipment,t.data.category,t.data.contact,t.data.message].join(' ').toLowerCase().includes(q.toLowerCase()))
 const t=items.find(x=>x.id===selected)||items[0],a=t?.data
 const e=d.enquiries.find(x=>x.reference===t?.ref)
 const publication=d.quotes.find(q=>q.enquiry_id===e?.id && q.publication)?.publication
 const registered=!!t?.registered_at&&(!publication||publication.registered===true)
 const testCopy=d.quotes.find(q=>q.enquiry_id===e?.id && q.test_copy_receipt)?.test_copy_receipt
 return <section className="ops">
 <div className="opFilters"><input placeholder="Search client, ticket or shipment" aria-label="Search tickets" value={q} onChange={e=>search(e.target.value)}/><select aria-label="Filter tickets" value={status} onChange={e=>setStatus(e.target.value)}>{['Active','Open','In progress','Resolved','All'].map(x=><option key={x}>{x}</option>)}</select></div>
 {t?<div className="opGrid ticketPane"><div className="card ticketList">{items.map(r=><button key={r.id} aria-pressed={r===t} onClick={()=>view(r.id)}><div className="opRow"><b>{r.ref}</b><small>{ago(r.created)}</small></div><strong>{r.data.contact}</strong><small>{r.data.category} · {r.state}</small></button>)}</div>
 <article className="card opPanel"><div className="opRow"><h2>{t.ref} · {a.category}</h2><select aria-label="Ticket state" value={t.state} disabled={busy} onChange={ev=>act('ticket-state',{id:t.id,state:ev.target.value},'Ticket updated')}>{['Open','In progress','Resolved'].map(x=><option key={x}>{x}</option>)}</select></div>
 <p><strong>{a.contact}</strong>{a.email} {a.phone} {a.shipment}</p>
 <p className="opDraft">{a.message||[a.origin+' → '+a.destination,a.mode,a.cargo,a.weight,a.dimensions,a.pickup,a.documents,a.notes].filter(Boolean).join(' · ')}</p>
 {a.estimate&&<div className="opWarning"><b>Sample quote · USD {a.estimate.total}</b><p>{a.estimate.basis} · Verify costs before approval.</p></div>}
 <div className="opFields">
   <div>Gmail · Thank-you<strong>{t.mail}</strong>
     {testCopy &&
       <small>{testCopy==='CHECK_SENT'
        ?'Test PDF · Check Sent':'Test PDF · Gmail receipt saved'}</small>}
   </div>
   <div>MiLog{/^(LINKED|RECEIPT) · /.test(t.crm)?<>
      <strong>{registered?'Quote in register':publication?.status==='pending'?'Pending receipt':'Request submitted'}</strong>
      {!registered&&<small>Waiting for the quote to appear in MiLog</small>}
      {publication&&<p><small>{publication.proof&&registered?'PDF · '+publication.proof:'PDF unverified'}{publication.detailHttp===404?' · Last lookup returned 404':''}{publication.upload?.http>=400?' · PDF upload failed ('+publication.upload.http+')':''}</small></p>}
      {publication?.updated&&!registered&&<small>Register checked {ago(publication.updated)}</small>}
      <p><a className="link" target="_blank" rel="noreferrer" href="https://portal.milog.org/crm/requests">Request register ↗</a></p>
      <p><a className="link" target="_blank" rel="noreferrer"
        href={t.verified_contact_url||'https://portal.milog.org/crm'}>{t.verified_contact_url?'View verified CRM lead':'Check CRM contacts'} ↗</a></p>
      <small style={{overflowWrap:'anywhere'}}>Receipt {t.crm.split(' · ')[1]}</small>
   </>:<strong>{t.crm}</strong>}</div>
 </div>
 {t.analysis?<><div className="opRow"><h3>Suggested response</h3><Badge value={t.analysis.priority}/></div><p>{t.analysis.summary}</p><strong>{t.analysis.next}</strong><p className="opDraft">{t.analysis.draft}</p><small>{t.analysis.engine}</small></>:<p>Waiting for analysis. Refresh for updates.</p>}
 <div className="opButtons">{t.analysis?.draft&&<CopyText text={t.analysis.draft}/>}
 <button className="btn" onClick={()=>go('agents','ticket:ticket:'+t.id)}><Sparkles/>Review with AI</button>{e&&<button className="btn primary" onClick={()=>go('enquiries',e.id)}>View quotation <ArrowRight/></button>}</div>
 </article></div>:<div className="card"><Empty icon={Ticket}>{mode==='sample'?'Switch to Live workspace to see client requests.':'No tickets match this view.'}</Empty></div>}
 </section>
}
