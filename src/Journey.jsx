import React,{useState} from 'react'
import {ports} from './Dashboard'
import {MapPin,Plus,Minus,LocateFixed,Route} from 'lucide-react'
import {icons} from './shared'
const codes={MAA:'Chennai',BOM:'Mumbai',DEL:'Delhi',BLR:'Bengaluru',DXB:'Dubai',SIN:'Singapore',LHR:'London',JFK:'New York',LAX:'Los Angeles',FRA:'Frankfurt',ORD:'Chicago',HAM:'Hamburg',SHA:'Shanghai',PVG:'Shanghai',SYD:'Sydney',CDG:'Paris',HKG:'Hong Kong',ICN:'Seoul'}
function point(name){
 const raw=name?.trim().split(',')[0]||''
 const k=codes[raw.toUpperCase()]||Object.keys(ports).find(n=>n.toLowerCase()===raw.toLowerCase()||raw.toLowerCase().startsWith(n.toLowerCase()+' '))
 if(!k)return null
 const [x,y]=ports[k];return [360+2*x,169-2*y]
}
export function Journey({s}){
 const [zoom,scale]=useState(1),[pin,set]=useState(''),[offset,move]=useState([0,0])
 const a=point(s.origin), b=point(s.destination),Icon=icons[s.mode]||Route
 const last=point(s.last_location)
 const days=v=>v==null?'Unconfirmed':v+' day'+(v===1?'':'s')
 const date=v=>v?new Date(v+'T00:00:00Z').toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}):'Unconfirmed'
 const done=s.status==='Delivered'
 const valid=a&&b&&String(a)!==String(b)
 const fit=valid?Math.min(3,530/Math.max(1,Math.abs(a[0]-b[0])),200/Math.max(1,Math.abs(a[1]-b[1]))):1
 const z=fit*zoom,w=720/z,h=292/z
 const cx=valid?(a[0]+b[0])/2:360,cy=valid?(a[1]+b[1])/2:146
 const view=[Math.min(720-w,Math.max(0,cx-w/2+offset[0])),Math.min(292-h,Math.max(0,cy-h/2+offset[1])),w,h]
 const when=v=>v?new Date(v).toLocaleString('en-GB',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}):'Unconfirmed'
 const events=s.events?.length?s.events:[{status:s.status,location:s.last_location,recorded:s.updated_at}]
 return <div className="journey"><div className="jr-title"><strong>{s.reference}</strong><span>{s.status}</span></div>
 <div className="routeLabel">{s.origin}<i/><Icon size={20}/><i/>{s.destination}</div>
 {valid?<div className="atlas">
 <svg viewBox={view.join(' ')} aria-label="Approximate route between booked cities" onPointerDown={e=>{e.currentTarget.setPointerCapture(e.pointerId)}} onPointerMove={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId))move(([x,y])=>[x-e.movementX*w/e.currentTarget.clientWidth,y-e.movementY*h/e.currentTarget.clientHeight])}}>
 <image width="720" height="292" href="/land.svg"/>
 <path d={'M'+a+' Q'+cx+','+Math.max(1,Math.min(a[1],b[1])-Math.min(55/z,Math.abs(a[0]-b[0])*.62))+' '+b} stroke="#ed541d" strokeDasharray="6 3" strokeWidth="2.4" vectorEffect="non-scaling-stroke" fill="none"/>
 {[a,b].map(([x,y],i)=><g key={i} onClick={()=>set(i?s.destination:s.origin)}><circle cx={x} cy={y} r={16/z} fill="#ff652333"/><circle cx={x} cy={y} r={7/z} stroke="white" strokeWidth={2/z} fill={i?'#ec511c':'#0d2544'}/></g>)}
 {last&&<g onClick={()=>set('Last reported · '+s.last_location)}><title>{s.last_location}</title><circle cx={last[0]} cy={last[1]} r={12/z} stroke="#00846c" strokeWidth={2/z} fill="#10c69733"/><circle cx={last[0]} cy={last[1]} r={5/z} fill="#00846c" stroke="white" strokeWidth={1.5/z}/></g>}
 </svg>
 <div>{[[Plus,()=>scale(Math.min(zoom*1.4,5)),'Zoom in'],[Minus,()=>scale(Math.max(zoom/1.4,1/fit)),'Zoom out'],[LocateFixed,()=>{scale(1);move([0,0]);set('')},'Fit route']].map(([I,fn,name])=><button type="button" key={name} aria-label={name} onClick={fn}><I size={16}/></button>)}</div><small>{pin||'Route overview · not live GPS'}</small>
 </div>:<p className="caption">Map unavailable for these locations. See the latest recorded events below.</p>}
 <div className="jr-last"><MapPin size={20}/><div>Last reported location<strong>{s.last_location||'Awaiting a location update'}</strong></div><small>{s.location_at?when(s.location_at):''}</small></div>
 <div className="jr-meta">
 {[
 ['Departure date',date(s.departed_on)],[done?'Delivered on':s.overdue?'Previous ETA':'Estimated arrival',date(done?s.delivered_on:s.eta)],
 [done?'Total transit time':s.overdue?'Original transit estimate':'Estimated transit time',days(s.transit_days)],
 [done?'Service':'Time elapsed',done?s.mode+' freight':days(s.elapsed_days)]
 ].map(([label,value])=><div key={label}>{label}<strong>{value}</strong></div>)}
 </div>
 {!done&&<p className="jr-caption">{s.overdue?'The previous arrival estimate has passed. An updated ETA is pending.':s.remaining_days!=null?days(s.remaining_days)+' to estimated arrival · '+s.mode+' freight':s.mode+' freight · Awaiting an arrival estimate'}</p>}
 <h4>Tracking history</h4>
 {events.map((e,i)=><div className="jr-step" key={i}><MapPin size={17}/><div><strong>{e.status}</strong>{e.location||'Location unavailable'}</div><small>{when(e.recorded)}</small></div>)}
 </div>
}
