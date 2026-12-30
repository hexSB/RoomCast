import {mountScreen,extraScreens} from './desk-live.js'
import {monitorRequest,openMonitor} from './monitor-stream.js'
import {roomRequest} from './rooms.js'
const id=name=>document.getElementById(name)
const failure={
  3:'Allow Screen & System Audio Recording in macOS for the app it identifies, then reopen RoomCast. No system audio is requested.',
  4:'The display could not be filtered safely. Close camera overlays and choose it again.',
  5:'The display stopped or changed. Choose it again to preview.',
  6:'Display paused. Its image has been removed. Choose it again to resume.'
}
export function setupEquibopDesk(input,hint){
  const slots=[]
  let visible=[],custom,generation=0,stopped=false
  const help=id('deskHelp'),chooser=id('displayList')
  const note=text=>{
    help.classList.toggle('alert',!!text)
    help.textContent=text||'Shown displays reopen live next session. Hide keeps a private preview. Check for private messages before showing a display.'
    if(text&&id('deskPanel').hidden)hint(text,6500)
  }
  let listing=null
  // The bedroom's laptop always shows the built-in display. Imported rooms have no such rule.
  const fits=(display,s)=>custom||display.builtIn===(s.index===0)
  function update(){
    input.screens=visible.map(s=>s.shown?s.feed:null)
    extraScreens(slots.filter(s=>s.feed&&!visible.includes(s)).length)
    const count=input.screens.filter(Boolean).length
    const connected=slots.filter(s=>s.feed).length
    id('liveCount').hidden=!count
    id('liveCount').textContent=count+' live'
    id('stopScreens').hidden=!connected
    const subtitle=id('screenSummary')
    subtitle.classList.toggle('publishing',!!count)
    subtitle.textContent=count?count+' display'+(count===1?'':'s')+' in the room':
      connected?'Displays in private preview':'Display feeds off'
    for(const s of visible){
      const shown=s.shown
      const mode=!s.feed?'idle':!s.feed.revision?'starting':shown?'live':'preview'
      s.card.dataset.mode=mode
      s.state.textContent={idle:'Artwork',starting:'Connecting…',preview:'Preview only',live:'In the room'}[mode]
      s.state.title=s.sourceName
      s.remove.hidden=!s.feed
      s.action.disabled=s.busy||mode==='starting'
      s.action.textContent=s.busy?'Please wait…':!s.feed?'Choose':shown?'Hide':'Show'
      s.action.setAttribute('aria-label',s.action.textContent+' · '+s.label)
    }
  }
  function cancelList(){
    listing?.abort()
    listing=null
    chooser.hidden=true
    chooser.replaceChildren()
  }
  function clear(s){
    const feed=s.feed
    s.shown=false
    s.feed=null;s.busy=false;s.sourceName=''
    if(feed){
      // Withdrawing the preview closes its native capture on the server,
      // even if the separate stop acknowledgement never reaches this page.
      feed.abort()
      feed.canvas.remove()
      if(feed.id)monitorRequest('stop/'+feed.id).catch(()=>{})
    }
    update()
  }
  function remember(s,forget=false){
    const choice=forget?{name:''}:s.key?{key:s.key,shown:s.shown}:{name:s.sourceName}
    return roomRequest('display',{slot:s.index,...choice}).catch(()=>note('Could not save the display choice.'))
  }
  function preview(s,display,restoreLive=false){
    cancelList()
    clear(s)
    note('')
    s.sourceName=display.name
    s.key=display.key
    s.builtIn=display.builtIn
    const feed=openMonitor('preview/'+s.index+'/'+display.id,()=>{
      if(s.feed!==feed)return
      if(restoreLive)toggle(s)
      else update()
    },code=>{
      if(s.feed!==feed)return
      clear(s)
      note(failure[code]||failure[5])
    },display.key)
    s.feed=feed
    feed.canvas.setAttribute('aria-label',display.name+' · private preview')
    feed.canvas.title=display.name
    s.glass.append(feed.canvas)
    update()
  }
  async function choose(s){
    generation++
    cancelList()
    note('')
    const pending=listing=new AbortController()
    const head=document.createElement('div'),label=document.createElement('strong'),cancel=document.createElement('button')
    head.className='row'
    label.textContent='Choose a display for '+s.label
    cancel.textContent='Cancel'
    cancel.onclick=cancelList
    head.append(label,cancel)
    chooser.append(head)
    chooser.hidden=false
    try{
      const r=await monitorRequest('list',pending.signal)
      if(!r.ok)throw r.status
      const displays=(await r.json()).filter(d=>fits(d,s))
      if(pending!==listing)return
      if(!displays.length){
        cancelList()
        note(custom?'No display available. Connect or wake one and try again.':s.index===0?'No built-in display available. Open the laptop and try again.':'Connect an external display to use the center monitor.')
        return
      }
      for(const d of displays){
        const option=document.createElement('button'),name=document.createElement('span'),size=document.createElement('small')
        option.className='displayOption'
        name.textContent=d.name
        size.textContent=d.width+' × '+d.height
        option.append(name,size)
        option.onclick=()=>{stopped=false;preview(s,d);remember(s)}
        chooser.append(option)
      }
      chooser.querySelector('.displayOption').focus({preventScroll:true})
      chooser.scrollIntoView({block:'nearest'})
    }catch(status){
      if(listing!==pending)return
      cancelList()
      note(status===403?failure[3]:'No display list available. Check the connection and try again.')
    }
  }
  async function toggle(s){
    const feed=s.feed
    if(!feed)return choose(s)
    if(!feed.revision||s.busy)return
    cancelList()
    note('')
    const show=!s.shown
    s.busy=true
    if(!show){s.shown=false;remember(s)}
    update()
    try{
      const response=await monitorRequest((show?'show/':'hide/')+feed.id,AbortSignal.timeout(4500))
      if(s.feed!==feed)return
      if(!response.ok||!feed.revision)throw Error('Lost monitor')
      if(show){s.shown=true;remember(s)}
      s.busy=false;update()
    }catch{
      if(s.feed===feed){clear(s);note(failure[5])}
    }
  }
  function close(){
    generation++
    stopped=true
    cancelList()
    for(const slot of slots)clear(slot)
    note('')
  }
  function stopScreens(){
    close()
    roomRequest('pause').catch(()=>note('Could not save the stop.'))
  }
  id('stopScreens').onclick=stopScreens
  function layout(imported){
    custom=imported
    cancelList()
    const cards=Array.from(document.querySelectorAll('.monitor'))
    // Keep the source's numbered place in custom rooms. In Bedroom, map a
    // built-in display to Laptop and an external one to Center, live first.
    const slot=i=>slots[i]??={home:i,sourceName:'',feed:null,shown:false,busy:false}
    visible=cards.map((card,i)=>{
      if(custom)return slot(i)
      const matches=slots.filter(s=>s.feed&&s.builtIn===(i===0))
      const chosen=matches.find(s=>s.shown&&s.home===i)??matches.find(s=>s.shown)??matches[0]
      if(chosen)return chosen
      // Reserve the matching index when free. Never evict an offscreen feed.
      return slot(i).feed?null:slot(i)
    })
    cards.forEach((card,i)=>{
      const s=visible[i]??=slots.find(s=>!s.feed&&!visible.includes(s))??slot(slots.length)
      mountScreen(s,card,i)
      s.action.onclick=()=>toggle(s)
      s.remove.onclick=()=>{generation++;remember(s,true);cancelList();clear(s);note('')}
    })
    note('');update()
    const version=++generation
    if(!stopped)reconnect(version).catch(console.error)
  }
  // Only a unique monitor ID with a saved Show decision may go live.
  // Legacy display names are allowed to reconnect privately.
  async function reconnect(version){
    await window.roomCastReady
    const {displays:names}=await (await roomRequest('list')).json()
    if(version!==generation)return
    for(const s of visible)if(s.feed)remember(s)
    if(!visible.some(s=>!s.feed&&names[s.index]))return
    const r=await monitorRequest('list')
    if(!r.ok)return
    const displays=await r.json()
    if(version!==generation)return
    const used=new Set()
    for(const s of visible){
      const saved=names[s.index]
      if(s.feed||!saved||saved.paused)continue
      const same=displays.filter(d=>saved.key?d.key===saved.key:d.name===saved)
      if(saved.key&&same.length!==1)continue
      const display=same.find(d=>!used.has(d.id)&&fits(d,s))??same.find(d=>fits(d,s))
      if(!display)continue
      used.add(display.id)
      preview(s,display,!!saved.key&&saved.shown)
    }
  }
  return {stopScreens,close,cancelList,layout}
}
