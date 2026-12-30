import {makeStage} from './stage.js'
import {createTracker} from './tracking.js'
import {connectActivity,setupDesk} from './desk-live.js'
import {loadDisplays} from './native-displays.js'
import {setupEquibopDesk} from './equibop-desk.js'
import {controllerLink} from './link.js'
import {makeVideo} from './live-video.js'
import {setupRooms} from './rooms.js'
import {drawRate} from './pacing.js'
const id=k=>document.getElementById(k)
const cameraName=navigator.userAgent.includes('Windows')?'RoomCast Camera':'OBS Virtual Camera'
const canvas=id('render'), options=[...document.querySelectorAll('[data-view]')]
const link=location.pathname==='/control'?controllerLink(canvas):null
if(link){
  document.title='RoomCast • Private controls'
  document.body.classList.add('controller')
  id('deskPanel').querySelector('section p').textContent='Retina goes on the left laptop and the external display goes in the center. Only Show makes a preview visible to viewers. The right screen keeps its wallpaper.'
  id('privacyInfo').textContent='The video shows the 3D room and any monitors you choose to show. Camera tracking stays on this Mac. Controls stay private.'
  id('panel').querySelector('.keys').textContent='1–8 change angle · R recenter · W wave'
  id('clean').remove()
  id('video').remove()
  const note=document.createElement('div')
  note.id='privacy'
  const title=document.createElement('strong')
  title.textContent='Private preview'
  note.setAttribute('role','status')
  window.roomCastSharing=audio=>{
    title.textContent=audio===true?'Sharing room · System audio on':'Sharing room · Private controls'
    if(audio===true){
      note.title='Private controls. System audio includes other Mac apps, not Equibop or its calls. End the share to stop audio.'
      id('privacyInfo').textContent+=' System audio includes other Mac apps, not Equibop or its calls. Hiding a display keeps the sound on. End the share to stop it.'
    }
  }
  const summary=document.createElement('span')
  summary.id='screenSummary'
  summary.textContent='Display feeds off'
  note.append(title,summary)
  document.querySelector('header .spacer').after(note)
  const end=id('popout')
  end.id='endSession'
  end.className='share'
  end.querySelector('span').textContent='End session'
  end.querySelector('use').setAttribute('href','#close')
  end.onclick=link.close
}
let stage, desk, disconnectActivity, session='idle', actionTimer, pop=null, stream=null, cameraRequest=0, viewRequest=0, videoTip=''
const active=()=>['loading','searching','tracking'].includes(session)
function hint(text,duration=3300){
  clearTimeout(actionTimer)
  id('hint').hidden=!text
  id('hint').textContent=text
  if(duration)actionTimer=setTimeout(()=>id('hint').hidden=true,duration)
}
function toggleSettings(open){
  if(open)toggleDesk(false)
  id('panel').hidden=!open
  id('prefs').setAttribute('aria-expanded',open)
}
function toggleDesk(open){
  if(open)toggleSettings(false)
  else desk?.cancelList?.()
  id('deskPanel').hidden=!open
  id('desk').setAttribute('aria-expanded',open)
}
function setClean(on){
  document.body.classList.toggle('clean',on)
  toggleSettings(false)
  toggleDesk(false)
  if(!on)hint('')
}
function getDemo(){
  return !active()&&id('demo').checked&&session!=='error'
}
const inHeadView=()=>document.querySelector('[data-view=head]').getAttribute('aria-pressed')==='true'
function holdView(on){
  const button=id('hold')
  button.hidden=!inHeadView()||!active()
  stage.input.holdView=on&&!button.hidden
  button.setAttribute('aria-pressed',stage.input.holdView)
  button.querySelector('span').textContent=stage.input.holdView?'Resume view':'Hold view'
  button.querySelector('use').setAttribute('href',stage.input.holdView?'#resumeView':'#pauseView')
}
function updateStatus(status,message){
  session=status
  const names={loading:'Connecting…',tracking:'Tracking',searching:'Looking for face',error:'Camera off',stopped:'Camera off',idle:'Camera off'}
  id('status').dataset.state=status
  id('statusText').textContent=getDemo()?(link?'Camera off · Demo':'Demo motion'):names[status]
  id('cameraText').textContent=active()?(status==='loading'?'Cancel':'Stop camera'):'Start camera'
  id('cameraIcon').setAttribute('href',active()?'#stop':'#cam')
  id('camera').classList.toggle('on',active())
  id('recenter').disabled=status!=='tracking'
  if(stage){
    stage.input.demo=getDemo()
    if(status!=='tracking')stage.input.pose=null
    holdView(stage.input.holdView)
  }
  if(status==='error')hint(message,8500)
  else if(status==='loading')hint('Look straight ahead while the camera starts.',4500)
  else if(status==='tracking'){
    // The webcam's own messages would otherwise hide the next step.
    hint(videoTip,9000)
    videoTip=''
  }
}
const tracker=createTracker({onStatus:updateStatus,onPose(pose){if(stage)stage.input.pose=pose},
  onNoGPU:()=>hint('This graphics card cannot run the tracking. The processor does it instead.',6200)})
async function refreshDevices(){
  try{
    const devices=await tracker.listDevices(),el=id('device')
    const old=el.value
    el.replaceChildren(new Option('Default camera',''))
    devices.forEach((d,i)=>{if(d.deviceId)el.add(new Option(d.label||('Camera '+(i+1)),d.deviceId))})
    if([...el.options].some(o=>o.value===old))el.value=old
  }catch{}
}
async function startCamera(){
  const rid=++cameraRequest
  try{
    await tracker.start(id('device').value||undefined)
    if(rid===cameraRequest)await refreshDevices()
  } catch(e){
    if(rid===cameraRequest&&session!=='error'&&e.name!=='AbortError')updateStatus('error',e.message)
  }
}
async function selectView(name){
  if(!stage||id('room').disabled)return
  const req=++viewRequest
  try{
    if(name==='orbit'||name==='head')hint('Loading 3D room…',0)
    if(!await stage.change(name))return
    for(const el of options)el.setAttribute('aria-pressed',el.dataset.view===name)
    holdView(false)
    if(name==='head')hint(active()?'R to recenter · F to hold the view':'Start camera to look around with your head.')
    else hint(name==='orbit'?'Drag to rotate · Scroll to fly to the pointer · Right-drag to move':'')
  }catch(e){
    if(link)return link.close()
    if(req===viewRequest)hint('This angle could not load. Please reopen RoomCast.',6200)
    console.error(e)
  }
}
function outputState(open){
  id('popout').classList.toggle('open',open)
  id('popout').querySelector('span').textContent=open?'Show call window':'Open call window'
}
function releaseFeed(){
  for(const t of stream?.getTracks()??[])t.stop()
  stream=null
}
function detachCall(who){
  if(pop===who){releaseFeed();pop=null;outputState(false)}
}
function attachCall(who,video){
  if(pop!==who)return
  releaseFeed()
  stream=canvas.captureStream(maxFPS())
  video.srcObject=stream
  video.play().catch(()=>hint('Reopen the call window to resume playback.'))
  outputState(true)
}
function showOutput(){
  if(pop&&!pop.closed){pop.focus();window.chrome?.webview?.postMessage({type:'call-focus'});return}
  const w=Math.min(1280,screen.availWidth-52)
  pop=window.open('output.html','RoomCastLive','popup=yes,resizable=yes,width='+w+',height='+Math.round(w*9/16))
  if(!pop)hint('Allow pop-ups, or press H and share this window.',6000)
  else hint('Choose “RoomCast Live” in the screen sharing menu of your call.',5600)
}
const video=makeVideo(canvas,state=>{
  const live=state==='live',setup=state==='approve'||state==='install'
  id('video').classList.toggle('open',live)
  id('video').querySelector('span').textContent=live?'Stop video':video.on?'Cancel':'Start video'
  id('setup').hidden=!setup
  if(setup){
    const text=state==='approve'?
      'Turn on OBS Virtual Camera under Camera Extensions, in Login Items & Extensions. RoomCast continues by itself. If it is not listed, open OBS once and click Start Virtual Camera.':
      'RoomCast sends video through the free OBS camera. Install OBS in Applications, open it once and click Start Virtual Camera. After that you never need to open it.'
    // This repeats while waiting. Only announce a change.
    if(id('setupText').textContent!==text)id('setupText').textContent=text
    id('setupOpen').textContent=state==='approve'?'Open Settings':'Get OBS'
  }
  if(state==='starting')hint('Starting video…',0)
  else if(state==='off'||setup)hint('')
  if(!live)videoTip=''
  if(live){
    const tip=`Video is on. In Discord, choose “${cameraName}” as your camera.`
    if(session!=='tracking')videoTip=tip
    if(!active())startCamera()
    else hint(tip,9000)
  }else if(state==='denied')hint('Allow RoomCast under System Settings → Privacy & Security → Camera, then try again.',9000)
  else if(state==='missing')hint('RoomCast Camera is missing. Run the RoomCast installer again.',9000)
  else if(state==='failed')hint('Video stopped. If another app or RoomCast window is sending to the camera, stop it there and try again.',9000)
})
function stopCamera(){++cameraRequest;tracker.stop()}
function toggleVideo(){
  if(!video.on)return video.start()
  const live=id('video').classList.contains('open')
  video.stop()
  if(live)stopCamera()
}
window.addEventListener('pagehide',()=>{
  video.stop()
  desk?.close?.()
  disconnectActivity?.()
  releaseFeed()
  if(pop&&!pop.closed)pop.close()
  tracker.stop()
})
// A capped clock keeps the clean window active when the controls sit behind the call.
function maxFPS(){
  const size=id('quality').value
  return size==='1920'?60:size==='3840'?24:30
}
let next=0,fastUntil=0,preview=true,timer,lost=false
function tick(){
  clearTimeout(timer)
  if(link?.closed||lost)return
  // Keep the paired renderers in lockstep. During scene loads, do not
  // saturate the graphics queue while waiting for the previous draw.
  if(link&&!link.canDraw(tick))return
  const now=performance.now()
  if(pop?.closed)window.detachCall(pop)
  const fps=drawRate({maxFPS:maxFPS(),busy:active()||stage.input.desk||now<fastUntil,linked:link,
    hidden:document.hidden,focused:document.hasFocus(),call:pop,video:video.on})
  if(!fps){timer=setTimeout(tick,200);return}
  const step=1000/fps
  if(now>=next-1||next-now>step){
    if(!preview)tracker.poll(now)
    stage.draw(now,preview)
    video.frame(now)
    next=next>now-step*.65&&next<=now+1?next+step:now+step
  }
  timer=setTimeout(tick,Math.max(1,next-performance.now()-.6))
}
const viewSettings=['smoothing','turn','tilt','comfort']
const saved=['hands','gpu','quality','amount','demo','darkRoom',...viewSettings]
function restore(){
  for(const k of saved){
    const el=id(k)
    const val=localStorage.getItem('rc.'+k)
    if(val!=null){
      if(el.type==='checkbox')el.checked=val==='true'
      else if(el.type==='range'||[...el.options].some(o=>o.value===val))el.value=val
    }
    el.addEventListener('change',()=>localStorage.setItem('rc.'+k,el.type==='checkbox'?el.checked:el.value))
  }
}
function viewPreferences(){
  stage.input.turn=Number(id('turn').value)/100
  stage.input.smoothing=Number(id('smoothing').value)/100
  stage.input.comfort=id('comfort').checked
  const tilt=Number(id('tilt').value)
  stage.input.tilt=tilt*Math.PI/180
  for(const [key,label] of [['turn',stage.input.turn.toFixed(1)+'×'],['smoothing',id('smoothing').value+'%'],['tilt',(tilt>0?'+':'')+tilt+'°']]){
    document.querySelector('output[for='+key+']').value=label
    id(key).setAttribute('aria-valuetext',label)
  }
}
function applySettings(){
  tracker.setHands(id('hands').checked)
  tracker.setGPU(id('gpu').checked)
  stage.input.darkRoom=id('darkRoom').checked
  stage.input.amount=Number(id('amount').value)/100
  viewPreferences()
  stage.quality(Number(id('quality').value))
  updateStatus(session)
}
const list=document.querySelector('.monitors'),bedroom=list.cloneNode(true)
const description=id('deskPanel').querySelector('section p'),bedroomText=description.textContent
function replaceDesk(next){
  next?.commit()
  list.replaceChildren(...bedroom.cloneNode(true).children)
  description.textContent=bedroomText
  if(stage.custom){
    description.textContent=link?
      'Choose a display for any screen. Only Show makes a preview visible to viewers.':
      'Choose a source for any screen. Show makes it visible to viewers.'
    const card=list.firstElementChild
    list.replaceChildren(...Array.from({length:stage.custom},(_,i)=>{
      const copy=card.cloneNode(true)
      copy.dataset.screen=i
      copy.querySelector('strong').textContent='Screen '+(i+1)
      copy.querySelector('.remove').setAttribute('aria-label','Disconnect screen '+(i+1))
      return copy
    }))
  }
  desk??=link?setupEquibopDesk(stage.input,hint):setupDesk(stage.input,hint)
  desk.layout(!!stage.custom)
  if(!link)window.stopRoomCastScreens=desk.stopScreens
}
async function bind(){
  if(!link)await loadDisplays(hint)
  disconnectActivity=connectActivity(stage.input,hint)
  replaceDesk()
  await setupRooms({hint,stage,link,replaceDesk})
  if(stage.problem)hint(stage.problem,12000)
  if(link){
    window.roomCastPreview=visible=>{preview=visible}
  }else{
    window.detachCall=detachCall
    window.attachCall=attachCall
    id('popout').onclick=showOutput
    id('video').onclick=toggleVideo
    id('setupOpen').onclick=()=>video.setup()
    id('setupCancel').onclick=()=>video.stop()
    id('clean').onclick=()=>setClean(true)
    canvas.addEventListener('dblclick',()=>setClean(!document.body.classList.contains('clean')))
  }
  id('desk').onclick=()=>toggleDesk(id('deskPanel').hidden)
  id('deskDismiss').onclick=()=>toggleDesk(false)
  options.forEach(el=>el.onclick=()=>selectView(el.dataset.view))
  id('camera').onclick=()=>{if(active()){stopCamera();hint('Camera stopped.')}else startCamera()}
  id('hold').onclick=()=>holdView(!stage.input.holdView)
  id('recenter').onclick=()=>{holdView(false);tracker.recenter();hint('Centered on your current position.')}
  id('gesture').onclick=()=>{fastUntil=performance.now()+2100;stage.wave()}
  id('prefs').onclick=()=>{toggleSettings(id('panel').hidden);if(!id('panel').hidden)refreshDevices()}
  id('dismiss').onclick=()=>toggleSettings(false)
  id('device').onchange=()=>{if(active())startCamera()}
  id('hands').onchange=e=>tracker.setHands(e.target.checked)
  id('gpu').onchange=e=>{
    tracker.setGPU(e.target.checked)
    if(!window.chrome?.webview&&active())startCamera()
  }
  id('darkRoom').onchange=e=>stage.input.darkRoom=e.target.checked
  id('amount').oninput=e=>stage.input.amount=Number(e.target.value)/100
  for(const k of viewSettings)id(k).oninput=viewPreferences
  id('resetView').onclick=()=>{
    for(const k of viewSettings){
      const el=id(k)
      if(el.type==='checkbox')el.checked=el.defaultChecked
      else el.value=el.defaultValue
      el.dispatchEvent(new Event('change'))
    }
    viewPreferences()
  }
  id('quality').onchange=e=>{stage.quality(Number(e.target.value));if(pop&&!pop.closed)window.attachCall(pop,pop.document.querySelector('video'))}
  id('demo').onchange=()=>updateStatus(session)
  document.addEventListener('pointerdown',e=>{
    if(!e.target.closest('#panel, #prefs'))toggleSettings(false)
    if(!e.target.closest('#deskPanel, #desk, #stopScreens'))toggleDesk(false)
  })
  window.addEventListener('keydown',e=>{
    if(e.altKey||e.ctrlKey||e.metaKey||e.repeat)return
    if(e.key==='Escape'){
      if(e.shiftKey)desk.stopScreens()
      setClean(false);return
    }
    const k=e.key.toLowerCase()
    if(k==='f'&&!id('hold').hidden&&e.target.tagName!=='SELECT')id('hold').click()
    if(['SELECT','INPUT'].includes(e.target.tagName))return
    if(!link&&k==='h')setClean(!document.body.classList.contains('clean'))
    if(k==='r')id('recenter').click()
    if(k==='w')id('gesture').click()
    if(options[Number(k)-1])options[Number(k)-1].click()
  })
}
// Let the loopback server exit after the last studio window closes. The Windows app has no server.
if(!link&&!window.chrome?.webview){
  const connection=new EventSource('/presence')
  window.addEventListener('pagehide',()=>connection.close())
}
async function boot(){
  id('gpu').checked=!window.chrome?.webview // Mac chips are alike. Windows graphics cards differ, so it starts off there.
  if(!link)restore()
  stage=await makeStage(canvas,link?.publish)
  if(link?.closed)return
  applySettings()
  await bind()
  tick()
  if(!link)document.addEventListener('visibilitychange',tick)
  if(link)await window.roomCastReady
  id('wait').hidden=true
  document.body.dataset.ready='true'
  if(!link)canvas.addEventListener('webglcontextlost',()=>{lost=true;video.stop();tracker.stop();desk.stopScreens();disconnectActivity();hint('Graphics paused. Reload to reopen the room.',0)})
}
boot().catch(error=>{
  if(link)return link.close()
  id('wait').textContent='RoomCast could not open the 3D scene. Start the app with hardware acceleration enabled in Chrome.'
  console.error(error)
})
