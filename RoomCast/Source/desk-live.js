// Input and display sessions live only in the studio that turned them on.
// The popup receives a rendering of the scene, never a source stream.
const id=name=>document.getElementById(name)
const stopStream=stream=>stream?.getTracks().forEach(t=>t.stop())
export function connectActivity(input,hint){
  const follow=id('follow')
  let session=null
  function off(){
    session?.abort()
    session=null
    input.desk=null
    follow.checked=false
    id('desk').classList.remove('following')
  }
  follow.checked=false
  const host=window.chrome?.webview
  if(host){
    host.addEventListener('message',({data})=>{
      if(!follow.checked)return
      if(data.type==='desk'){
        input.desk=data
        id('desk').classList.add('following')
      }else if(data.type==='desk-off'){
        off()
        hint('Keyboard and mouse tracking could not start.',6200)
      }
    })
    follow.onchange=()=>{
      host.postMessage({type:follow.checked?'desk-start':'desk-stop'})
      if(!follow.checked)off()
    }
    return ()=>{if(follow.checked){follow.checked=false;follow.onchange()}}
  }
  follow.onchange=async()=>{
    if(!follow.checked)return off()
    const controller=session=new AbortController()
    try{
      const r=await fetch('/desk-input',{method:'POST',headers:{'X-RoomCast':'desk'},cache:'no-store',signal:controller.signal})
      if(!r.ok)throw Error('Input stream unavailable')
      const reader=r.body.pipeThrough(new TextDecoderStream()).getReader()
      let buffer=''
      while(session===controller){
        const {done,value}=await reader.read()
        if(session!==controller)return
        if(done)break
        const lines=(buffer+value).split('\n')
        buffer=lines.pop()
        if(lines.length){
          input.desk=JSON.parse(lines.at(-1))
          id('desk').classList.add('following')
        }
      }
    }catch{}
    if(session===controller){
      off()
      hint('Keyboard and mouse tracking stopped. Reopen RoomCast to reconnect.',6200)
    }
  }
  return off
}

export function setupDesk(input,hint){
  const disconnectActivity=connectActivity(input,hint)
  const help=id('deskHelp'),helpText=help.textContent
  const slots=Array.from(document.querySelectorAll('.monitor'),card=>({
    card,glass:card.querySelector('.glass'),state:card.querySelector('small'),
    action:card.querySelector('.source'),remove:card.querySelector('.remove'),
    request:0,video:null,pending:false,ready:false
  }))
  function note(text){
    help.classList.toggle('alert',!!text)
    help.textContent=text||helpText
  }
  function update(){
    const count=input.screens.filter(Boolean).length
    id('liveCount').hidden=!count
    id('liveCount').textContent=count+' live'
    id('stopScreens').hidden=!slots.some(s=>s.video||s.pending)
    slots.forEach((s,i)=>{
      const muted=s.video?.srcObject?.getVideoTracks()[0]?.muted
      const mode=s.pending?'pending':!s.video?'idle':muted?'muted':!s.ready?'starting':
        input.screens[i]?'live':'preview'
      s.card.dataset.mode=mode
      s.state.textContent={idle:'Artwork',pending:'Choosing…',starting:'Connecting…',muted:'Paused',preview:'Preview only',live:'In the room'}[mode]
      s.remove.hidden=!s.video&&!s.pending
      s.action.disabled=['starting','muted','pending'].includes(mode)
      s.action.textContent=input.screens[i]?'Hide':s.video?'Show':'Choose'
      s.action.setAttribute('aria-label',s.action.textContent+' · '+s.card.querySelector('strong').textContent)
    })
  }
  function clear(i){
    const s=slots[i]
    s.request++
    input.screens[i]=null
    s.pending=s.ready=false
    if(s.video){
      stopStream(s.video.srcObject)
      s.video.srcObject=null
      s.video.remove()
      s.video=null
    }
    update()
  }
  async function choose(i){
    const s=slots[i],request=++s.request
    if(!navigator.mediaDevices?.getDisplayMedia){
      note('Screen sharing is unavailable. Open RoomCast with Chrome.')
      return
    }
    s.pending=true;note();update()
    try{
      const controller=window.CaptureController?new CaptureController():null
      controller?.setFocusBehavior?.('no-focus-change')
      const stream=await navigator.mediaDevices.getDisplayMedia({
        video:{width:{ideal:1280,max:1600},height:{ideal:800,max:1000},frameRate:{ideal:15,max:20}},
        audio:false,selfBrowserSurface:'exclude',surfaceSwitching:'exclude',monitorTypeSurfaces:'include',
        ...(controller?{controller}:{})
      })
      if(request!==s.request){stopStream(stream);return}
      const track=stream.getVideoTracks()[0]
      const v=s.video=document.createElement('video')
      v.muted=true;v.playsInline=true;v.disablePictureInPicture=true
      v.srcObject=stream;s.pending=false
      s.glass.append(v)
      if(!track||track.readyState==='ended'){clear(i);return}
      track.onended=()=>{if(s.video===v)clear(i)}
      track.onmute=()=>{if(s.video===v){input.screens[i]=null;update()}}
      track.onunmute=update
      if(track.getSettings().displaySurface==='monitor')
        note('A full display can include notifications. Move RoomCast off that display to avoid a repeating image.')
      update()
      await v.play()
      if(request!==s.request)return
      s.ready=true
      update()
    }catch(e){
      if(request!==s.request)return
      clear(i)
      note(e.name==='NotAllowedError'||e.name==='AbortError'?
        navigator.userAgent.includes('Windows')?'No source added.':'No source added. If blocked, check Screen Recording access for Google Chrome in System Settings.':
        'This source could not start. Try a different window or display.')
    }
  }
  slots.forEach((s,i)=>{
    s.action.onclick=()=>{
      if(!s.video){choose(i);return}
      if(input.screens[i])input.screens[i]=null
      else if(s.ready)input.screens[i]=s.video
      update()
    }
    s.remove.onclick=()=>{clear(i);note()}
  })
  function stopScreens(){
    slots.forEach((_,i)=>clear(i))
    note()
  }
  id('stopScreens').onclick=stopScreens
  update()
  return {
    stopScreens,
    close(){stopScreens();disconnectActivity()}
  }
}
