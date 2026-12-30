// Input and display sessions live only in the studio that turned them on.
// The popup receives a rendering of the scene, never a source stream.
import {nativeDisplays} from './native-displays.js'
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
  const slots=[],native=nativeDisplays(),chooser=id('displayList')
  const help=id('deskHelp'),helpText=native?'Shown displays reopen live. Hide keeps a private preview. Stop screens pauses automatic sharing.':help.textContent
  help.textContent=helpText
  let visible=[],listing,menu=0,stopped=false
  function saveDisplays(){
    if(!native?.save)return
    const items=Array.from({length:16},(_,i)=>{
      const saved=preference(i)
      return saved?.key?saved:null
    })
    native.save(items).catch(()=>hint('Could not save the screen preference.'))
  }
  function remember(s,source,save=true){
    const display=s.saved?.key||source?.key
    s.saved=source
    try{
      const key='rc.screen.'+s.index
      if(source)localStorage.setItem(key,JSON.stringify(source))
      else localStorage.removeItem(key)
      if(display&&save)saveDisplays()
    }catch{hint('Could not save the screen preference.')}
  }
  function note(text){
    help.classList.toggle('alert',!!text)
    help.textContent=text||helpText
  }
  function update(){
    input.screens=visible.map(s=>s.shown?s.feed||s.video:null)
    extraScreens(slots.slice(visible.length).filter(s=>s.video||s.feed||s.pending).length)
    const count=input.screens.filter(Boolean).length
    id('liveCount').hidden=!count
    id('liveCount').textContent=count+' live'
    id('stopScreens').hidden=!slots.some(s=>s.video||s.feed||s.pending)
    visible.forEach((s,i)=>{
      const muted=s.video?.srcObject?.getVideoTracks()[0]?.muted
      const mode=s.pending?'pending':!s.video&&!s.feed?'idle':muted?'muted':!s.ready?'starting':
        input.screens[i]?'live':'preview'
      s.card.dataset.mode=mode
      s.state.textContent={idle:'Artwork',pending:'Choosing…',starting:'Connecting…',muted:'Paused',preview:'Preview only',live:'In the room'}[mode]
      const saved=mode==='idle'&&s.saved
      if(saved)s.state.textContent=saved.key?(saved.paused?'Screen paused':'Screen unavailable'):'Last used · '+surfaces[saved.type]
      if(s.feed)s.state.title='Reopens automatically · '+s.feed.canvas.title
      else s.state.title=''
      s.remove.hidden=!s.video&&!s.feed&&!s.pending&&!saved
      s.remove.title=saved?'Forget saved source':'Disconnect and forget'
      s.remove.setAttribute('aria-label',s.remove.title+' · '+s.label)
      s.action.disabled=['starting','muted','pending'].includes(mode)
      s.action.textContent=input.screens[i]?'Hide':s.video||s.feed?'Show':
        saved?.key&&native?(saved.paused?'Resume':'Retry'):saved?.shown?'Choose & show':saved?'Reconnect':'Choose'
      s.action.setAttribute('aria-label',s.action.textContent+' · '+s.label)
    })
  }
  function clear(i){
    const s=slots[i]
    s.request++
    s.shown=false
    s.pending=s.ready=false
    if(s.feed){
      s.feed.abort()
      s.feed.canvas.remove()
      s.feed=null
    }
    if(s.video){
      stopStream(s.video.srcObject)
      s.video.srcObject=null
      s.video.remove()
      s.video=null
    }
    update()
  }
  function cancelList(){
    menu++
    chooser.hidden=true
    chooser.replaceChildren()
  }
  function displays(){
    return listing??=native.list().then(items=>items.filter(d=>d.key&&items.filter(x=>x.key===d.key).length===1))
      .finally(()=>{listing=null})
  }
  function connect(s,d,shown){
    if(slots.filter(x=>x.feed).length>=native.limit){
      note('Two automatic displays are connected. Use the temporary picker for another source.')
      return
    }
    s.attempted=true
    if(s.saved?.key!==d.key||s.saved.paused)remember(s,{type:'monitor',key:d.key,shown})
    const feed=native.open(s.index,d,()=>{
      if(s.feed!==feed)return
      s.ready=true
      s.shown=shown
      update()
    },code=>{
      if(s.feed!==feed)return
      clear(s.index)
      const message=code===3?'Allow Screen Recording for RoomCast in System Settings, then reopen the app.':
        'Saved display unavailable. Reconnect the monitor or choose another source.'
      note(message)
      if(id('deskPanel').hidden)hint(message,6000)
    })
    s.feed=feed
    feed.canvas.title=d.name
    s.glass.append(feed.canvas)
    update()
  }
  async function restore(s,manual=false){
    const saved=s.saved
    if(!native||!saved?.key||(!manual&&(saved.paused||s.attempted||stopped)))return
    s.attempted=true
    s.pending=true
    const request=++s.request
    const items=await displays().catch(()=>[])
    if(request!==s.request)return
    s.pending=false
    const d=items.find(d=>d.key===saved.key)
    if(d){note();connect(s,d,saved.shown)}
    else note('Saved display unavailable. Reconnect it and retry, or click × to forget it.')
    update()
  }
  async function choose(s){
    if(!native)return temporary(s.index)
    cancelList()
    const request=menu
    const row=document.createElement('div'),label=document.createElement('strong'),cancel=document.createElement('button')
    row.className='row'
    label.textContent='Remember a display for '+s.label
    cancel.textContent='Cancel'
    cancel.onclick=cancelList
    row.append(label,cancel)
    chooser.append(row)
    chooser.hidden=false
    note('Full displays can include notifications. Shown displays go live again when RoomCast opens.')
    function option(name,size,click){
      const button=document.createElement('button'),title=document.createElement('span'),detail=document.createElement('small')
      button.className='displayOption'
      title.textContent=name
      detail.textContent=size
      button.append(title,detail)
      button.onclick=()=>{cancelList();click()}
      chooser.append(button)
    }
    const items=await displays().catch(()=>[])
    if(request!==menu)return
    if(slots.filter(x=>x.feed).length<native.limit){
      for(const d of items)option(d.name,d.width+' × '+d.height,()=>connect(s,d,!!s.saved?.shown&&s.saved.key===d.key))
    }else note('Two automatic displays are connected. Use the temporary picker for another source.')
    if(!items.length)note('No available displays. You can still choose a temporary source.')
    option('Window, tab or screen','This session',()=>temporary(s.index))
    chooser.scrollIntoView({block:'nearest'})
  }
  async function temporary(i){
    const s=slots[i],request=++s.request
    if(!navigator.mediaDevices?.getDisplayMedia){
      note('Screen sharing is unavailable. Open RoomCast with Chrome.')
      return
    }
    const saved=s.saved?.key?null:s.saved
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
    cancelList()
    visible=Array.from(document.querySelectorAll('.monitor'),(card,i)=>{
      const s=slots[i]??={request:0,video:null,pending:false,ready:false,shown:false,saved:preference(i)}
      mountScreen(s,card,i)
      restore(s)
      // Chromium may pause a video while its card is off the page.
      const video=s.video
      if(video?.paused&&s.ready)video.play().catch(()=>{
        if(s.video===video){clear(i);note('This source stopped. Choose it again.')}
      })
      s.action.onclick=()=>{
        if(!s.video&&!s.feed){
          if(native&&s.saved?.key)restore(s,true)
          else choose(s)
          return
        }
        if(!s.ready||s.video?.srcObject.getVideoTracks()[0].muted)return
        s.shown=!s.shown
        if(s.saved)remember(s,{...s.saved,shown:s.shown})
        update()
      }
      s.remove.onclick=()=>{cancelList();remember(s,null);clear(i);note()}
      return s
    })
    update()
  }
  function close(){
    stopped=true
    cancelList()
    slots.forEach((_,i)=>clear(i))
    note()
  }
  function stopScreens(){
    // Explicit Stop survives relaunch. Closing the app preserves the last choice.
    for(let i=0;i<16;i++){
      const s=slots[i]??{index:i,saved:preference(i)}
      if(s.saved?.key)remember(s,{...s.saved,paused:true},false)
    }
    saveDisplays()
    close()
  }
  id('stopScreens').onclick=stopScreens
  return {stopScreens,close,cancelList,layout}
}
