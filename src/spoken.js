const digits = new Map('zero one two three four five six seven eight nine'.split(' ').map((s,i)=>[s,String(i)]))
digits.set('oh','0')
export function spokenNumber(value) {
  const parts = value.trim().toLowerCase().split(/[\s,.-]+/).filter(Boolean)
  const code = parts.map(part => /^\d+$/.test(part) ? part : digits.get(part))
  if (code.some(x => x === undefined)) return ''
  const result = code.join('')
  return /^\d{3,40}$/.test(result) ? result : ''
}

// Only a contiguous sequence of recognized digits may identify a booking.
// Keep the following question separate so the number isn't echoed or sent to Bolna.
export function spokenRequest(text) {
  const clean=String(text).trim().toLowerCase().replace(/[’]/g,"'").replace(/^(?:(?:please )?(?:track )?(?:my )?(?:shipment|tracking|booking)(?: number| code)?(?: is)?\s*[:#-]?\s*)/,'')
  const tokens=clean.split(/[\s,.-]+/).filter(Boolean)
  const parts=[]
  while(tokens.length&&(/^\d+$/.test(tokens[0])||digits.has(tokens[0]))) parts.push(tokens.shift())
  const code=spokenNumber(parts.join(' '))
  if(!code)return null
  const question=tokens.join(' ').replace(/^(?:and |then |please )+/,'').trim()
  if(question&&(!/^(?:what|where|when|how|is |has |did |do |can |could |tell |give |show |read |quote|quotation|quatation|qautation|rate|price|cost|status|eta|destination|origin|location|arrival|departure|duration|tracking|full |the |my |i (?:want|need))/.test(question)||/\b\d{3,}\b/.test(question)))return null
  return {code,question:question.slice(0,300)}
}

// One microphone stream per explicit call. Browser recognizers may end after silence.
// Only the recognizer restarts. An ended call never acquires a new microphone.
export function handsFreeCall({acquire,Recognition,handle,notify,speaking,finish,clock=globalThis}){
  let active=true,stream,listener,timer,processing=false,restarts=0
  function end(reason='Call ended. Microphone off.'){
    if(!active)return
    active=false
    clock.clearTimeout(timer)
    const r=listener
    listener=null
    try{r?.abort()}catch{}
    stream?.getTracks().forEach(t=>t.stop())
    finish(reason)
  }
  function listen(){
    if(!active||listener)return
    if(processing||speaking()){
      timer=clock.setTimeout(listen,220)
      return
    }
    const track=stream.getAudioTracks()[0]
    if(track?.readyState!=='live')return end('Microphone disconnected.')
    const r=new Recognition()
    listener=r
    r.lang='en-US'
    r.continuous=true
    r.interimResults=false
    const own=()=>active&&listener===r
    r.onstart=()=>{if(own())notify('Microphone on · Listening')}
    r.onresult=async event=>{
      if(!own())return
      let words=[]
      for(let i=event.resultIndex||0;i<event.results.length;i++){
        if(event.results[i].isFinal)words.push(event.results[i][0].transcript.trim())
      }
      const text=words.join(' ').trim()
      if(!text)return
      if(/^(?:please )?(?:end (?:the )?call|hang up|stop (?:the )?call)[.!?]?$/i.test(text))return end()
      if(processing||speaking())return
      restarts=0
      processing=true
      notify('Microphone on · Checking your question')
      try{await handle(text)}
      catch{if(own())notify('Microphone on · Please ask again')}
      finally{processing=false;if(own())notify('Microphone on · Listening')}
    }
    r.onerror=event=>{
      if(!own())return
      if(event.error==='no-speech'){restarts=0;return}
      end(['not-allowed','service-not-allowed'].includes(event.error)?
        'Microphone permission needed. You can type instead.':'Speech recognition stopped. Microphone off. You can type instead.')
    }
    const started=Date.now()
    r.onend=()=>{
      if(!own())return
      listener=null
      restarts=Date.now()-started<800?restarts+1:0
      if(restarts>=3)return end('Speech recognition is unavailable. Microphone off.')
      timer=clock.setTimeout(listen,250)
    }
    try{r.start(track)}catch{end('Voice input is unavailable. Microphone off.')}
  }
  async function start(){
    try{
      stream=await acquire()
      if(!active){stream.getTracks().forEach(t=>t.stop());return}
      const track=stream.getAudioTracks()[0]
      if(!track)return end('No microphone available.')
      track.onended=()=>end('Microphone disconnected.')
      listen()
    }catch{end('Microphone unavailable. Check browser permissions or type your question.')}
  }
  start()
  return {end}
}
