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

// Captures belong to the session. Only the monitor cards and the set of
// surfaces in the renderer change when a new room comes into view.
export function mountScreen(s,card,index){
  Object.assign(s,{card,index,glass:card.querySelector('.glass'),state:card.querySelector('small'),
    action:card.querySelector('.source'),remove:card.querySelector('.remove'),
    label:card.querySelector('strong').textContent})
  const media=s.video||s.feed?.canvas
  if(media)s.glass.append(media)
}

export function extraScreens(count){
  const note=id('extraScreens')
  note.hidden=!count
  note.textContent=count+' more '+(count===1?'source stays':'sources stay')+' connected offscreen. Stop screens disconnects all.'
}

const surfaces={monitor:'Screen',window:'Window',browser:'Tab'}
function preference(i){
  try{
    const saved=JSON.parse(localStorage.getItem('rc.screen.'+i))
    if(saved&&Object.hasOwn(surfaces,saved.type)&&typeof saved.shown==='boolean')return saved
  }catch{}
  return null
}

export function setupDesk(input,hint){
  const help=id('deskHelp'),helpText=help.textContent
  const slots=[]
  let visible=[]
  function remember(s,source){
    s.saved=source
    try{
      const key='rc.screen.'+s.index
      if(source)localStorage.setItem(key,JSON.stringify(source))
      else localStorage.removeItem(key)
    }catch{hint('Could not save the screen preference.')}
  }
  function note(text){
    help.classList.toggle('alert',!!text)
    help.textContent=text||helpText
  }
  function update(){
    input.screens=visible.map(s=>s.shown?s.video:null)
    extraScreens(slots.slice(visible.length).filter(s=>s.video||s.pending).length)
    const count=input.screens.filter(Boolean).length
    id('liveCount').hidden=!count
    id('liveCount').textContent=count+' live'
    id('stopScreens').hidden=!slots.some(s=>s.video||s.pending)
    visible.forEach((s,i)=>{
      const muted=s.video?.srcObject?.getVideoTracks()[0]?.muted
      const mode=s.pending?'pending':!s.video?'idle':muted?'muted':!s.ready?'starting':
        input.screens[i]?'live':'preview'
      s.card.dataset.mode=mode
      s.state.textContent={idle:'Artwork',pending:'Choosing…',starting:'Connecting…',muted:'Paused',preview:'Preview only',live:'In the room'}[mode]
      const saved=mode==='idle'&&s.saved
      if(saved)s.state.textContent='Last used · '+surfaces[saved.type]
      s.remove.hidden=!s.video&&!s.pending&&!saved
      s.remove.title=saved?'Forget saved source':'Disconnect and forget'
      s.remove.setAttribute('aria-label',s.remove.title+' · '+s.label)
      s.action.disabled=['starting','muted','pending'].includes(mode)
      s.action.textContent=input.screens[i]?'Hide':s.video?'Show':saved?.shown?'Choose & show':saved?'Reconnect':'Choose'
      s.action.setAttribute('aria-label',s.action.textContent+' · '+s.label)
    })
  }
  function clear(i){
    const s=slots[i]
    s.request++
    s.shown=false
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
    const saved=s.saved
    s.pending=true;note();update()
    try{
      const controller=window.CaptureController?new CaptureController():null
      controller?.setFocusBehavior?.('no-focus-change')
      const stream=await navigator.mediaDevices.getDisplayMedia({
        video:{...(saved?{displaySurface:saved.type}:{}),width:{ideal:1280,max:1600},height:{ideal:800,max:1000},frameRate:{ideal:15,max:20}},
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
      track.onmute=()=>{if(s.video===v){s.shown=false;update()}}
      track.onunmute=()=>{if(s.video===v)update()}
      const type=track.getSettings().displaySurface
      if(type==='monitor')
        note('A full display can include notifications. Move RoomCast off that display to avoid a repeating image.')
      update()
      await v.play()
      if(request!==s.request)return
      s.ready=true
      // A new permission grant always requires a click. Only the explicit
      // Choose & show action may publish a freshly selected source.
      s.shown=!!saved?.shown&&saved.type===type&&!track.muted&&visible.includes(s)
      remember(s,Object.hasOwn(surfaces,type)?{type,shown:s.shown}:null)
      update()
    }catch(e){
      if(request!==s.request)return
      clear(i)
      note(e.name==='NotAllowedError'||e.name==='AbortError'?
        navigator.userAgent.includes('Windows')?'No source added.':'No source added. If blocked, check Screen Recording access for Google Chrome in System Settings.':
        'This source could not start. Try a different window or display.')
    }
  }
  function layout(){
    visible=Array.from(document.querySelectorAll('.monitor'),(card,i)=>{
      const s=slots[i]??={request:0,video:null,pending:false,ready:false,shown:false,saved:preference(i)}
      mountScreen(s,card,i)
      // Chromium may pause a video while its card is off the page.
      const video=s.video
      if(video?.paused&&s.ready)video.play().catch(()=>{
        if(s.video===video){clear(i);note('This source stopped. Choose it again.')}
      })
      s.action.onclick=()=>{
        if(!s.video){choose(i);return}
        if(!s.ready||s.video.srcObject.getVideoTracks()[0].muted)return
        s.shown=!s.shown
        if(s.saved)remember(s,{...s.saved,shown:s.shown})
        update()
      }
      s.remove.onclick=()=>{remember(s,null);clear(i);note()}
      return s
    })
    update()
  }
  function stopScreens(){
    slots.forEach((_,i)=>clear(i))
    note()
  }
  id('stopScreens').onclick=stopScreens
  return {stopScreens,layout}
}
