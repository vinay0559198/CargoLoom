import React,{useEffect,useRef,useState} from 'react'
import {AudioLines, Mic, PhoneOff} from 'lucide-react'
import {spokenRequest,handsFreeCall} from './spoken'

import { Volume2, Square, VolumeX } from 'lucide-react'

// A browser voice never reads an unverified tracking number, arbitrary input or stale answer.
export function useTrackingAudio() {
 const [enabled,setEnabled]=useState(true)
 const [talking,setTalking]=useState(false)
 const [inBolna,bolna]=useState(false)
 const [notice,notify]=useState('')
 const current=useRef(null), muted=useRef(false), auto=useRef(true)
 const supported=!!window.speechSynthesis&&!!window.SpeechSynthesisUtterance
 function stop(){
   if(current.current){
     current.current=null
     window.speechSynthesis?.cancel()
   }
   setTalking(false)
 }
 function enable(value){
   stop()
   notify('')
   auto.current=value
   setEnabled(value)
 }
 function call(value) {muted.current=value;bolna(value);stop()}
 function play(text,after,force=false){
   if(!supported||!text||muted.current||(!force&&!auto.current))return false
   stop()
   const synth=window.speechSynthesis
   const phrase=new SpeechSynthesisUtterance(text.replace(/\b\d{4}-\d{2}-\d{2}\b/g,iso=>
     new Date(iso).toLocaleDateString('en-US',{month:'long',day:'numeric',year:'numeric',timeZone:'UTC'})))
   const voice=synth.getVoices().find(v=>v.localService&&/^en(-|_)/i.test(v.lang))
   if(voice)phrase.voice=voice
   phrase.lang=voice?.lang||'en-US'
   phrase.rate=0.97
   current.current=phrase
   notify('')
   setTalking(true)
   const finish=failed=>{
     if(current.current!==phrase)return
     current.current=null
     setTalking(false)
     if(failed)notify('Audio could not play. Use the written update or try the Bolna call.')
     after?.()
   }
   phrase.onend=()=>finish(false)
   phrase.onerror=()=>finish(true)
   try{synth.speak(phrase)}catch{finish(true)}
   return true
 }
 useEffect(()=>{
   window.addEventListener('pagehide',stop)
   return ()=>{auto.current=false;stop();window.removeEventListener('pagehide',stop)}
 },[])
 return {supported,enabled,talking,notice,enable,play,stop,call,inBolna,isSpeaking:()=>!!current.current}
}
export function TrackingAudio({audio,shipment,disabled}){
 if(!audio.supported)return null
 const {enabled,talking,notice,stop,enable}=audio
 return <div className="trackingAudio">
   {talking&&shipment&&<button type="button" className="playUpdate" onClick={stop}><Square size={14} fill="currentColor"/> Stop audio</button>}
   <button type="button" className="speakToggle" role="switch" aria-checked={enabled} disabled={disabled} onClick={()=>enable(!enabled)}>
     {enabled?<Volume2 size={16}/>:<VolumeX size={16}/>} Speak answers <span aria-hidden="true"/>
   </button>
   {notice&&<small role="status">{notice}</small>}
 </div>
}
export function SpeechInput({shipment,onNumber,ask,audio,disabled,live,setLive,endRef}){
 const Recognition=window.SpeechRecognition||window.webkitSpeechRecognition
 const [status,notify]=useState('')
 const current=useRef(null),latest=useRef(null)
 latest.current={shipment,onNumber,ask,audio}
 function end(){current.current?.end()}
 useEffect(()=>{
   endRef.current=end
   window.addEventListener('pagehide',end)
   return ()=>{window.removeEventListener('pagehide',end);end();endRef.current=null}
 },[])
 if(!Recognition||!navigator.mediaDevices?.getUserMedia)
   return <div className="numberHint">Enter the number and ask Bolna after verification. Browser voice recognition is unavailable.</div>
 function start(){
   if(current.current)return end()
   audio.enable(true)
   notify('Waiting for microphone access…')
   setLive(true)
   const controller=new AbortController()
   const session=handsFreeCall({
     Recognition,
     acquire:()=>navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true},video:false}),
     notify,
     speaking:()=>!!window.speechSynthesis?.speaking||!!latest.current.audio.isSpeaking(),
     finish:note=>{
       controller.abort()
       latest.current.audio.stop()
       current.current=null
       setLive(false)
       notify(note)
     },
     handle:async words=>{
       if(controller.signal.aborted)return
       const {shipment,onNumber,ask,audio}=latest.current
       if(!shipment){
         const request=spokenRequest(words)
         if(!request){audio.play('Please say your shipment number one digit at a time.');return}
         await onNumber(request.code,request.question,controller.signal)
       }else{
         await ask(words.slice(0,300),controller.signal)
       }
     },
   })
   if(!controller.signal.aborted)current.current=session
 }
 return <div className={'numberHint'+(live?' callOpen':'')}>
   <button type="button" disabled={!live&&disabled} onClick={start} aria-pressed={live}>
     {live?<PhoneOff size={16}/>:<Mic size={16}/>}{live?'End call':shipment?'Ask by voice':'Track by voice'}
   </button>
   <span role="status">{live?(audio.talking?'Microphone on · Speaking':status):status||'Start a hands-free call. Your browser recognizes speech until you end the call.'}</span>
   {live&&<span className="voiceTip">{shipment?'Ask about the quotation, location or timing.':'Say each digit, then ask “What’s my quotation?”'}</span>}
 </div>
}

export function Voice({shipment,audio,localCall}) {
  const current=useRef(null)
  const [state,change]=useState('idle')
  const [lines,write]=useState([])
  const [message,show]=useState('')
  const [seconds,setSeconds]=useState(0)
  const active=state==='active',busy=state!=='idle'
  function close(note='Call ended.',unmount=false) {
    if(current.current)audio.call(false)
    const session=current.current
    current.current=null
    if(session){
      session.controller.abort()
      clearInterval(session.timer)
      session.call?.stop().catch(()=>{})
    }
    if(!unmount){change('idle');show(note)}
  }
  useEffect(()=>{
    const end=()=>close()
    window.addEventListener('pagehide',end)
    return ()=>{window.removeEventListener('pagehide',end);close('',true)}
  },[shipment.reference])
  async function start(){
    if(current.current)return close()
    audio.call(true)
    const session={controller:new AbortController()}
    current.current=session
    const ours=()=>session===current.current
    const failure=err=>{
      if(!ours())return
      close(err?.code==='microphone_denied'?'Allow microphone access in your browser or use text chat.':'Could not start the Bolna call. Try text chat or raise a ticket.')
    }
    change('connecting');write([]);show('Checking the latest shipment status…')
    try{
      const response=await fetch('/api/public/voice',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({reference:shipment.reference}),signal:session.controller.signal})
      if(!response.ok)throw Error()
      const {summary}=await response.json()
      if(!ours())return
      if(!summary||!shipment.voice?.key||!shipment.voice?.agent)throw Error()
      const call=new window.BolnaWebCall({publicKey:shipment.voice.key,agentId:shipment.voice.agent,
        userData:{shipment_status:summary},transcript:'final'})
      session.call=call
      show('Connecting to Bolna. Allow microphone access when prompted.')
      call.on('call-start',()=>{
        if(!ours())return
        change('active');setSeconds(0);show('Microphone on. Ask a question or select End call.')
        const started=Date.now()
        session.timer=setInterval(()=>{
          if(!ours())return
          const elapsed=Math.floor((Date.now()-started)/1000)
          setSeconds(elapsed)
        },500)
      })
      call.on('transcript',()=>{if(ours())write(call.getTranscript().slice(-6))})
      call.on('call-end',()=>{if(ours()){session.call=null;close()}})
      call.on('error',failure)
      await call.start()
      if(!ours())await call.stop().catch(()=>{})
    }catch(err){failure(err)}
  }
  if(!shipment.voice?.agent||!shipment.voice?.key)return null
  return <section className="voiceCard" aria-label="Bolna voice support">
    <div className="eyebrow"><AudioLines size={16}/>Voice support</div>
    <h3>Talk to CargoLoom</h3>
    <p>Ask Bolna for your quotation, last location or arrival date.</p>
    <button className={'voiceAction'+(active?' speaking':'')} type="button" disabled={localCall&&!busy} onClick={start}>
      <span className="micRing">{busy?<PhoneOff size={23}/>:<Mic size={26}/>}</span>
      <b>{active?'End call':busy?'Cancel connection':'Call CargoLoom'}</b>
      <span>{active?String(Math.floor(seconds/60))+':'+String(seconds%60).padStart(2,'0')+' / 2:00':busy?'Connecting…':localCall?'End the hands-free call first':'Start a browser call'}</span>
    </button>
    {message&&<p role="status">{message}</p>}
    {!!lines.length&&<div className="voiceTranscript">{lines.map(l=><p key={l.id}><b>{l.role==='user'?'You':'CargoLoom'}</b> {l.text}</p>)}</div>}
    <small>Bolna processes your audio, shipment details and any issued price. Bolna calls use trial credits and may be recorded. Bolna ends calls after 15 seconds of silence or two minutes. Use the hands-free option above for longer conversations. Text chat is free.</small>
  </section>
}
