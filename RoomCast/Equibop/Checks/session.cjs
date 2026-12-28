const {app,BrowserWindow,ipcMain,session,desktopCapturer,systemPreferences}=require('electron')
const path=require('path'),fs=require('fs'),os=require('os')
const assert=require('assert/strict')
const work=fs.mkdtempSync(path.join(os.tmpdir(),'roomcast-check-'))
app.setPath('userData',work)
const screens=!!process.env.TEST_RC_FIXTURES
if(screens){
 // Give the picker only a test launcher. Its isolated service uses the
 // packaged assets, and cannot request any physical display or window.
 app.setPath('home',work)
 process.env.TEST_RC_STATE=path.join(work,'stream-state')
 assert.equal(app.getPath('home'),work)
 const helper=path.join(work,'Documents/local_exports/RoomCast/RoomCast.app/Contents/MacOS/RoomCast')
 fs.mkdirSync(path.dirname(helper),{recursive:true})
 fs.writeFileSync(helper,'#!/bin/zsh\nexec "$TEST_RC_NODE" "$S/monitor-tests/server.cjs" "$@"\n',{mode:0o700})
}
app.commandLine.appendSwitch('use-angle','metal')
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows')
app.commandLine.appendSwitch('disable-renderer-backgrounding')
app.commandLine.appendSwitch('use-fake-device-for-media-stream')
app.commandLine.appendSwitch('mute-audio')
app.dock?.hide()
const wait=ms=>new Promise(r=>setTimeout(r,ms))
let clean,control,owner
app.on('browser-window-created',(_,w)=>{
 w.showInactive=()=>{}
 const c=w.webContents
 c.on('console-message',d=>{if(d.level!=='debug')console.log(d.level,d.message.slice(0,160))})
 c.on('did-fail-load',(_,n,text,url)=>console.log('failed',text,url.split('/').at(-1)))
 c.on('did-finish-load',()=>{
   if(c.getURL().endsWith('/clean'))clean=w
   if(c.getURL().endsWith('/control'))control=w
   console.log('loaded',c.getURL().split('/').at(-1))
 })
})
let enumerations=0
desktopCapturer.getSources=async()=>{enumerations++;return []}
const permissionCalls=[]
systemPreferences.askForMediaAccess=async type=>{permissionCalls.push(type);return true}
const js=(w,code)=>w.webContents.executeJavaScript(code,true)
const go=(code)=>js(owner,code)
const timeout=setTimeout(()=>{console.error('timeout');app.exit(2)},105000)
const stopped=async()=>{for(let i=0;i<50;i++){if(control?.isDestroyed()&&clean?.isDestroyed())return;await wait(100)}throw Error('capture windows remained open')}
const png=async name=>{
 const data=await go('snap()')
 fs.writeFileSync(path.join(__dirname,name+'.png'),Buffer.from(data.split(',')[1],'base64'))
}
async function run(){
 const internal='https://discord.com/__roomcast-fixture'
 const s=session.defaultSession
 s.webRequest.onBeforeRequest((r,reply)=>reply({cancel:r.url!==internal}))
 s.protocol.handle('https',()=>new Response('<!doctype html><video muted autoplay></video>',{headers:{'Content-Type':'text/html'}}))
 const vendor=fs.readFileSync(__dirname+'/renderer.js','utf8')
 ipcMain.on("VCD_GET_RENDERER_SCRIPT",e=>e.returnValue=vendor)
 const plugin=require('./plugin.cjs')
 ipcMain.handle('test:open',plugin.openRoomCast)
 ipcMain.handle('test:closed',plugin.waitForRoomCastClose)
 ipcMain.handle('test:cancel',plugin.closeRoomCast)
 const event={};ipcMain.emit('VCD_GET_RENDERER_SCRIPT',event)
 assert(event.returnValue.includes('roomcast:scene'))
 // Execute the patched capture section from the local vendor renderer, with
 // the same returned stream and per-share close promise as the picker.
 const capture=event.returnValue.match(/([\w$]+)=([\w$]+)\.getVideoTracks\(\)\[0\];([\w$]+)\?\.contentHint&&\(\1\.contentHint=\3\.contentHint\);[\s\S]*?(?=try\{await \1\.applyConstraints\()/)
 assert(capture?.[0].includes('roomCastClosed'))
 const picked=JSON.parse(fs.readFileSync(__dirname+'/picker-selected.json','utf8'))
 assert.deepEqual(picked,{id:'roomcast:scene',audio:true,contentHint:'detail',includeSources:'None'})
 owner=new BrowserWindow({show:false,webPreferences:{preload:__dirname+'/preload.cjs',backgroundThrottling:false}})
 await owner.loadURL(internal)
 if(screens){
   process.env.TEST_RC_OWNER=owner.getMediaSourceId().split(':')[1]
   process.env.TEST_RC_PID=String(process.pid)
 }
 const setup=await go(`
  window.selectAction='show'
  const picked=${JSON.stringify(picked)}
  const onCapture=(${capture[2]},${capture[3]})=>{const ${capture[0]}}
  window.Equibop={Components:{ScreenShare:{openScreenSharePicker:async list=>{
    if(list.length) throw Error('Ordinary screen data exposed')
    if(selectAction==='forged')return {id:'roomcast:scene'}
    const start=pilot.open()
    if(selectAction==='cancel'){
      await pilot.cancel()
      throw 'Aborted'
    }
    const opened=await start
    if(!opened)throw Error("Preview failed")
    const audio=selectAction==='show' && opened===true
    window.options={...picked,audio,roomCastClosed:audio?pilot.closed():undefined}
    return {...picked,audio}
  }}}}
  const v=document.querySelector("video")
  window.startShare=async(audio=true)=>{
     const stream=await navigator.mediaDevices.getDisplayMedia({video:true,audio})
     onCapture(stream,options)
     window.track=stream.getVideoTracks()[0]
     window.sound=stream.getAudioTracks()[0]
     v.srcObject=stream;await v.play()
     return [stream.getTracks().length,stream.getAudioTracks().length,track.getSettings().displaySurface,v.videoWidth,v.videoHeight]
  }
  window.snap=()=>{const c=document.createElement('canvas');c.width=v.videoWidth;c.height=v.videoHeight
    c.getContext("2d").drawImage(v,0,0);return c.toDataURL()}
  pilot.open()
 `)
 assert.equal(setup,false)
 const cam=await go("navigator.mediaDevices.getUserMedia({video:true}).then(s=>{s.getTracks().forEach(t=>t.stop());return 'open'},e=>e.name)")
 console.log("Direct Discord camera",cam);assert.notEqual(cam,"open")
 assert.deepEqual(permissionCalls,[])
 assert.equal(await go("navigator.mediaDevices.getUserMedia({audio:true}).then(s=>{s.getTracks().forEach(t=>t.stop());return 'microphone retained'},e=>e.name)"),'microphone retained')
 const feed=await go("startShare()")
 console.log('Share tracks incl video, audio, surface, size',feed)
 assert.deepEqual(feed.slice(0,3),[2,1,'browser'])
 assert.equal(await go("sound.label"),"System audio")
 // The sandboxed fake device supplies a periodic 400 Hz test pulse. Only
 // measure its presence. No recording, actual desktop audio or call.
 assert(app.commandLine.hasSwitch('use-fake-device-for-media-stream'))
 const signal=await go(`(async()=>{
   const ctx=new AudioContext({sampleRate:48000}),meter=ctx.createAnalyser(),out=ctx.createGain()
   meter.smoothingTimeConstant=0;meter.fftSize=2048;out.gain.value=0
   ctx.createMediaStreamSource(v.srcObject).connect(meter).connect(out).connect(ctx.destination)
   await ctx.resume()
   const a=new Float32Array(meter.frequencyBinCount)
   try{
     for(let n=0;n<120;n++){
       await new Promise(r=>setTimeout(r,15))
       meter.getFloatFrequencyData(a)
       if(a[17]>-55 && a[17]===Math.max(...a))return true
     }
     return false
   }finally{await ctx.close()}
 })()`)
 assert(signal)
 console.log('PASS one system audio track with synthetic pulse and a separate RoomCast video track')
 assert.equal(await go('track.contentHint'),'detail')
 await go('track.applyConstraints({width:{max:1920},height:{max:1080},frameRate:{ideal:60,max:60}})')
 assert(clean&&control)
 await wait(450)
 console.log('Captured WebContents',clean.webContents.isBeingCaptured(),control.webContents.isBeingCaptured())
 assert(clean.webContents.isBeingCaptured()&&!control.webContents.isBeingCaptured())
 const security=await js(clean,`[...['camera','microphone','display-capture'].map(k=>document.featurePolicy.allowsFeature(k)),document.querySelectorAll('canvas').length,document.querySelectorAll('video,button,header,aside').length,document.body.innerText]`)
 console.log('clean capabilities, canvas, other elements and text',security)
 assert.deepEqual(security,[false,false,false,1,0,''])
 assert.deepEqual(await js(control,`[...['camera','microphone','display-capture'].map(k=>document.featurePolicy.allowsFeature(k)),document.querySelector('#onlyDesk')===null,document.querySelector('#status').dataset.state]`),[true,false,false,true,'idle'])
 assert.equal(await js(clean,"navigator.mediaDevices.getUserMedia({video:true}).then(s=>{s.getTracks().forEach(t=>t.stop());return 'open'},e=>e.name)"),'NotAllowedError')
 assert.equal(await js(control,"navigator.mediaDevices.getUserMedia({audio:true}).then(s=>{s.getTracks().forEach(t=>t.stop());return 'open'},e=>e.name)"),'NotAllowedError')
 assert.equal(await js(control,"navigator.mediaDevices.getUserMedia({video:true}).then(s=>{s.getTracks().forEach(t=>t.stop());return 'open'},e=>e.name)"),'open')
 assert.equal(await go("navigator.mediaDevices.getUserMedia({video:true}).then(s=>{s.getTracks().forEach(t=>t.stop());return 'open'},e=>e.name)"),'NotAllowedError')
 console.log('Media requests reached only the permitted fake devices',permissionCalls)
 const face=fs.readFileSync(process.env.S+'/tracker-tests/fixture.js','utf8')
 await js(control,'(()=>{'+face+'\nsettings.visible=true;window.trial=settings;window.fixtureStream=cameras;document.getElementById("camera").click()})()')
 for(let i=0;i<65;i++){
   if(await js(control,"document.getElementById('status').dataset.state")==='tracking')break
   await wait(160)
 }
 const status=await js(control,"document.getElementById('status').dataset.state")
 console.log('Synthetic face status',status)
 assert.equal(status,'tracking')
 const helpers=()=>require('child_process').execFileSync('ps',['-Ao','command='],{encoding:'utf8',maxBuffer:1e8}).split('\n').filter(l=>l===path.resolve(process.env.TEST_RC_RESOURCES,'../MacOS/RoomCast')+' --track').length
 assert.equal(helpers(),1)
 console.log('PASS tracks on the graphics chip')
 await js(clean,`window.observer=new BroadcastChannel('roomcast-scene-v1')
    window.seen=0;window.malformed=false
    observer.onmessage=({data})=>{
      // This third listener sees both numeric frames and their sequence ACKs.
      if(Number.isSafeInteger(data)&&data>0&&(!window.latest||data===latest[0]))return
      if(!(data instanceof Float64Array)||data.length!==94||!data.every(Number.isFinite))window.malformed=true
      else {window.latest=Array.from(data);window.seen++}
    };true`)
 await js(control,"document.querySelector('[data-view=head]').click()")
 for(let i=0;i<80;i++){
   if(await js(clean,"window.latest?.[1]===7"))break
   await wait(110)
 }
 await wait(600)
 assert.equal(await js(clean,"window.latest?.[1]"),7)
 assert.deepEqual(await js(clean,"latest.slice(5,8)"),[-.072,1.22,-.047])
 assert.deepEqual(await js(control,"['comfort','smoothing','turn','tilt'].map(k=>{const e=document.getElementById(k);return e.type==='checkbox'?e.checked:e.value})"),[true,'62','160','0'])
 const held=await js(clean,"latest.slice(8,12)")
 const steps=await js(clean,"seen")
 await png('HeadPOV')
 // The fixture keeps both windows offscreen. Exercise the actual main-process
 // event handlers while the head moves and count private WebGL submissions.
 await js(control,`window.previewCalls=0
   const gl=document.getElementById('render').getContext('webgl2')
   const draw=gl.drawElements.bind(gl)
   gl.drawElements=(...args)=>{window.previewCalls++;return draw(...args)}
   true`)
 control.emit('minimize')
 await wait(100)
 const paused=await js(control,'previewCalls')
 await js(control,"trial.turn=1;trial.lookUp=.12;document.getElementById('prefs').click()")
 await wait(1050)
 const turned=await js(clean,"latest.slice(8,12)")
 const samples=await js(clean,"seen")-steps
 console.log('Head POV turn, quaternion Y change, draws in ~1.1 s',turned[1]-held[1],samples)
 assert(turned[1]-held[1]>.064&&samples>=10)
 assert.equal(await js(control,'previewCalls'),paused)
 control.emit('restore')
 await wait(300)
 assert(await js(control,'previewCalls')>paused)
 console.log('PASS minimized private preview paused, tracked output continued, drawing resumed')
 assert.equal(await js(clean,"malformed"),false)
 assert.equal(await go('track.readyState'),'live')
 assert.equal(await js(clean,"document.querySelectorAll('video,button,header,aside').length"),0)
 assert(!control.webContents.isBeingCaptured()&&clean.webContents.isBeingCaptured())
 fs.writeFileSync(__dirname+'/HeadControls.png',(await control.webContents.capturePage()).toPNG())
 await png('HeadTurn')
 await js(control,"window.dispatchEvent(new KeyboardEvent('keydown',{key:'f'}))")
 await wait(120)
 assert.equal(await js(control,"document.querySelector('#hold').getAttribute('aria-pressed')"),'true')
 const frozen=await js(clean,"latest.slice(8,12)")
 const activeAvatar=await js(clean,"latest[15]")
 await js(control,"trial.turn=-1;trial.lookUp=-.28")
 await wait(740)
 assert.deepEqual(await js(clean,"latest.slice(8,12)"),frozen)
 assert(Math.abs(await js(clean,"latest[15]")-activeAvatar)>.08)
 await js(control,"document.getElementById('hold').click()")
 await wait(1050)
 assert((await js(clean,'latest[9]'))<held[1]-.05)
 console.log('PASS seated eye, active avatar during exact camera hold, smooth release to current turn')
 await js(control,"trial.turn=1;trial.lookUp=.12")
 await wait(900)
 await js(control,"document.getElementById('recenter').click()")
 await wait(780)
 assert(Math.abs((await js(clean,"latest[9]"))-held[1])<.04)
 await js(control,"trial.turn=0;trial.lookUp=0")
 await wait(350)
 await js(control,"document.getElementById('recenter').click()")
 console.log('PASS Head POV, numeric scene only, isolated controls, tracking and recenter')
 await js(control,`document.querySelector('[data-view=across]').click();document.querySelector('#desk').click()`)
 await wait(840)
 assert.equal(await js(control,"document.querySelector('#privacy strong').textContent"),"Sharing room · System audio on")
 fs.writeFileSync(__dirname+'/Controls.png',(await control.webContents.capturePage()).toPNG())
 await png('Shared')
 if(screens)await require('./equibop.cjs')({clean,control,js,go,png,wait})
 await js(clean,"observer.close()")
 await js(control,"document.getElementById('camera').click()")
 await wait(160)
 assert.equal(await js(control,"fixtureStream.every(t=>t.readyState==='ended')"),true)
 assert.equal(helpers(),0)
 assert.equal(await go('track.readyState'),'live')
 assert.equal(await go('sound.readyState'),'live')
 await js(control,`const label=document.createElement('div');label.textContent='PRIVATE CONTROL TEST';Object.assign(label.style,{position:'fixed',inset:'0',background:'magenta',color:'white',fontSize:'70px',zIndex:9999});document.body.append(label)`)
 await wait(450)
 fs.writeFileSync(__dirname+'/Covered.png',(await control.webContents.capturePage()).toPNG())
 await png('Isolated')
 const marker=await go(`(()=>{const v=document.querySelector('video'),c=document.createElement('canvas');c.width=100;c.height=60;const ctx=c.getContext('2d');ctx.drawImage(v,0,0,100,60);const p=ctx.getImageData(0,0,100,60).data;let pink=0,lit=0;for(let i=0;i<p.length;i+=4){if(p[i]>220&&p[i+1]<40&&p[i+2]>220)pink++;if(p[i]>44)lit++}return [pink,lit]})()`)
 console.log('Private color pixels, scene lit pixels',marker);assert(marker[0]===0&&marker[1]>2000)
 assert.equal(await js(control,"getComputedStyle(document.body.lastElementChild).backgroundColor"),'rgb(255, 0, 255)')
 assert.equal(await go('track.stop(); sound.readyState'),'ended')
 await stopped()
 console.log('PASS stopping just the video immediately stopped system audio, preview and renderer')
 for(const action of ['forged','cancel']){
   const r=await go(`selectAction='${action}';startShare().then(()=>'unexpected',e=>e.name)`)
   console.log('Rejected',action,r);assert.notEqual(r,'unexpected')
 }
 await wait(400)
 for(const mode of ["selectAction='silent';startShare()","selectAction='show';startShare(false)"]){
   assert.deepEqual((await go(mode)).slice(0,3),[1,0,'browser'])
   await wait(630)
   assert.equal(await js(control,"document.querySelector('#privacy strong').textContent"),"Sharing room · Private controls")
   await go('track.stop()')
   await stopped()
 }
 console.log('PASS no sound when the switch is off or the request is video only')
 await go("selectAction='show';startShare()")
 await wait(360)
 await js(control,"document.getElementById('endSession').click()").catch(()=>{})
 await stopped();await wait(450)
 const state=await go('track.readyState')
 console.log("End session track",state)
 assert.equal(state,'ended')
 assert.equal(await go('sound.readyState'),'ended')
 await go("startShare()")
 await wait(500)
 await js(clean,"document.getElementById('render').dispatchEvent(new Event('webglcontextlost'))").catch(()=>{})
 await stopped();await wait(400)
 assert.equal(await go('track.readyState'),'ended')
 assert.equal(await go('sound.readyState'),'ended')
 console.log("Lost renderer ended share")
 await go("startShare()")
 await wait(450)
 await js(control,"new BroadcastChannel('roomcast-scene-v1').postMessage({bad:'invalid'})")
 await stopped()
 await wait(400)
 assert.equal(await go("track.readyState"),'ended')
 assert.equal(await go('sound.readyState'),'ended')
 console.log("Invalid non-numeric data ended share")
 assert.equal(enumerations,0)
 console.log('PASS isolated renderer, ordinary camera block, stop paths, zero desktop enumerations')
}
app.whenReady().then(run).then(()=>{clearTimeout(timeout);app.exit(0)}).catch(e=>{console.error(e);app.exit(1)})
