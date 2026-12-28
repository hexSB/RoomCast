// Run on a Windows desktop with RoomCast installed and closed: npm install playwright-core, then
// node test.mjs <fixture.js from Source/tracker-tests> [app folder]. Windows stay hidden and no real webcam is used.
// Edge opens the installed RoomCast Camera, as a video app would.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import {once} from 'node:events'
import {chromium} from 'playwright-core'
import {launch} from './launch.mjs'
const app=process.argv[3]??path.join(process.env.ProgramFiles,'RoomCast')
const blank=http.createServer((q,r)=>{r.setHeader('content-type','text/html');r.end('<video muted playsinline></video>')}).listen(0,'127.0.0.1')
await once(blank,'listening')
const viewer=await chromium.launch({channel:'msedge',headless:true,args:['--use-fake-ui-for-media-stream']})
let studio
try{
  const v=await viewer.newPage()
  await v.goto('http://127.0.0.1:'+blank.address().port)
  const watch=()=>v.evaluate(async()=>{
    (await navigator.mediaDevices.getUserMedia({video:true})).getTracks().forEach(t=>t.stop())
    const all=(await navigator.mediaDevices.enumerateDevices()).filter(d=>d.kind==='videoinput')
    const camera=all.find(d=>d.label.startsWith('RoomCast Camera'))
    if(!camera)return all.map(d=>d.label)
    const video=document.querySelector('video')
    video.srcObject=await navigator.mediaDevices.getUserMedia({video:{deviceId:{exact:camera.deviceId},width:1920,height:1080}})
    await video.play()
    return [video.videoWidth,video.videoHeight]
  })
  const unwatch=()=>v.evaluate(()=>document.querySelector('video').srcObject.getTracks()[0].stop())
  const pixels=()=>v.evaluate(()=>{
    const x=new OffscreenCanvas(1920,1080).getContext('2d')
    x.drawImage(document.querySelector('video'),0,0)
    let s='';const {data}=x.getImageData(0,0,1920,1080)
    for(let i=0;i<data.length;i+=32768)s+=String.fromCharCode(...data.subarray(i,i+32768))
    return btoa(s)
  }).then(s=>Buffer.from(s,'base64'))
  const light=async()=>{const p=await pixels();let sum=0;for(let i=0;i<p.length;i+=404)sum+=p[i]+p[i+1]+p[i+2];return sum/(p.length/404*3)}
  const until=async(what,fn)=>{for(let i=0;i<80;i++){if(await fn())return;await v.waitForTimeout(100)}assert.fail('Timed out: '+what)}

  // The camera must open before RoomCast runs. Discord may look at it first.
  assert.deepEqual(await watch(),[1920,1080])
  await v.waitForTimeout(500)
  assert(await light()<2)
  console.log('opens as black while RoomCast is off')

  studio=await launch(app)
  const p=studio.page,errors=[]
  p.on('pageerror',e=>errors.push(e.message))
  await p.addInitScript({content:fs.readFileSync(process.argv[2],'utf8')+'\nObject.assign(window,{requests,cameras,settings})'})
  // Remember the canvas behind every picture sent, so one can be compared with what the viewer gets.
  await p.addInitScript(()=>{
    const shots=window.shots=[],sent=window.sent={count:0,hold:false,held:[]},read=WebGL2RenderingContext.prototype.readPixels
    WebGL2RenderingContext.prototype.readPixels=function(...a){
      if(sent.keep){const c=new OffscreenCanvas(1920,1080);c.getContext('2d').drawImage(this.canvas,0,0,1920,1080);shots.push(c)}
      return read.apply(this,a)
    }
    const host=chrome.webview,post=host.postMessage.bind(host)
    host.postMessage=m=>{
      if(m.type==='camera-frame'){
        if(sent.hold)return sent.held.push(m)
        sent.count++
        if(sent.keep){sent.shot=shots.shift();if(sent.keep++>5)sent.hold=true}
      }
      post(m)
    }
    window.release=()=>{Object.assign(sent,{keep:0,hold:false});sent.held.splice(0).forEach(m=>post(m))}
  })
  await p.reload()
  await p.waitForSelector('[data-ready]',{timeout:60000})
  assert(await p.evaluate(()=>isSecureContext&&!document.hidden))
  console.log('graphics',await p.evaluate(()=>{const gl=document.querySelector('canvas').getContext('webgl2');return gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL)}))
  const text=s=>p.waitForFunction(s=>document.querySelector('#video span').textContent===s,s,{timeout:20000})
  await p.click('[data-view=face]')
  await p.evaluate(()=>settings.visible=true)
  const start=async()=>{const t=Date.now();await p.click('#video');await text('Stop video');console.log('started in',Date.now()-t,'ms')}
  await start()
  await p.waitForFunction(()=>document.getElementById('hint').textContent.includes('RoomCast Camera'))
  await p.waitForSelector('#status[data-state=tracking]',{timeout:20000})
  await until('picture',async()=>await light()>40)
  await v.waitForTimeout(1500)
  const shown=await light()
  const fps=await v.evaluate(async()=>{
    const video=document.querySelector('video'),from=video.getVideoPlaybackQuality().totalVideoFrames,t=performance.now()
    await new Promise(r=>setTimeout(r,4000))
    return (video.getVideoPlaybackQuality().totalVideoFrames-from)*1000/(performance.now()-t)
  })
  console.log('camera fps',fps.toFixed(1))
  assert(fps>27&&fps<33)
  for(const quality of ['1280','1920','2560','3840']){
    await p.evaluate(q=>{release();shots.length=0;const e=document.getElementById('quality');e.value=q;e.dispatchEvent(new Event('change'))},quality)
    await v.waitForTimeout(500)
    await p.evaluate(()=>sent.keep=1)
    await p.waitForFunction(()=>sent.hold)
    await v.waitForTimeout(700)
    const got=await pixels(),want=Buffer.from(await p.evaluate(()=>{
      let s='';const {data}=sent.shot.getContext('2d').getImageData(0,0,1920,1080)
      for(let i=0;i<data.length;i+=32768)s+=String.fromCharCode(...data.subarray(i,i+32768))
      return btoa(s)
    }),'base64')
    const mean=[0,0,0];let error=0
    for(let i=0;i<got.length;i++)if(i%4<3){const d=got[i]-want[i];mean[i%4]+=d/(1920*1080);error+=d*d}
    const psnr=10*Math.log10(255**2/(error/(1920*1080*3)))
    console.log(quality,'PSNR',psnr.toFixed(1),'dB, mean colour error',mean.map(n=>n.toFixed(2)).join(' '))
    assert(psnr>36&&mean.every(n=>Math.abs(n)<1))
  }
  await p.evaluate(()=>{release();const e=document.getElementById('quality');e.value='1920';e.dispatchEvent(new Event('change'))})
  await p.reload();await p.waitForSelector('[data-ready]',{timeout:60000})
  await p.evaluate(()=>settings.visible=true);await p.click('[data-view=face]');await start()

  // Native tracking
  await p.waitForSelector('#status[data-state=tracking]',{timeout:20000})
  await p.evaluate(()=>{window.results=[];chrome.webview.addEventListener('message',({data})=>{if(data.type==='track-result')results.push(data)});Object.assign(settings,{visible:true,left:true,right:true})})
  const hands=n=>p.waitForFunction(n=>(results.at(-1)?.hands?.landmarks.length??0)===n,n,{timeout:10000})
  await hands(2)
  await p.evaluate(()=>{results.length=0});await v.waitForTimeout(2000)
  const rate=await p.evaluate(()=>results.length)/2
  console.log('tracks',rate,'times a second with both hands')
  assert(rate>24)
  await p.click('#recenter')
  await p.evaluate(()=>document.getElementById('hands').click());await hands(0)
  await p.evaluate(()=>document.getElementById('hands').click());await hands(2)
  for(const quick of [false,true]){
    await p.click('#camera');await p.waitForSelector('#status[data-state=stopped]')
    if(!quick){
      await p.evaluate(()=>{results.length=0});await v.waitForTimeout(500)
      assert(await p.evaluate(()=>results.length)<2) // One can still be on its way.
    }
    await p.click('#camera')
    if(quick){await p.click('#camera');await p.click('#camera')}
    await p.waitForSelector('#status[data-state=tracking]',{timeout:20000});await hands(2)
  }
  console.log('hands toggle, recenter, camera stop and restart')
  for(const gpu of [true,false]){
    const t=Date.now()
    await p.evaluate(()=>{results.length=0;document.getElementById('gpu').click()})
    await p.waitForFunction(gpu=>results.at(-1)?.gpu===gpu,gpu,{timeout:20000});await hands(2)
    assert(!(await p.textContent('#hint')).includes('cannot run'))
    console.log('tracks on the',gpu?'graphics card':'processor','after',Date.now()-t,'ms')
  }

  // Nobody watching: no pictures. Someone returns: pictures at once.
  await unwatch();await v.waitForTimeout(600)
  const idle=await p.evaluate(async()=>{const a=sent.count;await new Promise(r=>setTimeout(r,1000));return sent.count-a})
  assert.equal(idle,0)
  await watch();await until('picture after nobody watched',async()=>await light()>40)
  console.log('sends only while an app watches')

  await p.click('#video');await text('Start video')
  await until('dimmed',async()=>await light()<shown*.4)
  assert(await light()>2)
  // The viewer still has the camera open here, like Discord during a call.
  await start()
  await until('picture again',async()=>await light()>shown*.8)
  console.log('stop and restart during a call')

  assert.equal(await p.evaluate(()=>fetch('https://example.com').then(()=>'reached',()=>'blocked')),'blocked')
  await p.evaluate(()=>{location.href='https://example.com'});await v.waitForTimeout(500)
  assert.equal(new URL(p.url()).host,'roomcast.example')
  const headers=await p.evaluate(async()=>{const r=await fetch('/index.html');return ['content-security-policy','permissions-policy','referrer-policy','x-content-type-options'].map(k=>r.headers.get(k))})
  assert(headers.every(Boolean)&&headers[1].includes('microphone=()'))
  assert.equal(await p.evaluate(()=>navigator.mediaDevices.enumerateDevices().then(()=>navigator.permissions.query({name:'geolocation'})).then(s=>s.state)),'denied')

  // WebView2 swaps the page of a new window, which playwright does not follow. Look through its opener.
  await p.evaluate(()=>{const open=window.open;window.open=(...a)=>window.call=open.apply(window,a)})
  await p.click('#popout')
  await p.waitForFunction(()=>{const v=call.document.querySelector('video');return v?.videoWidth===1920&&v.currentTime>.2},null,{timeout:20000})
  assert.equal(await p.textContent('#popout span'),'Show call window')
  await p.evaluate(()=>call.close())
  await p.waitForFunction(()=>document.querySelector('#popout span').textContent==='Open call window')
  console.log('call window opens, plays and closes')

  await p.evaluate(()=>{window.desk=[];chrome.webview.addEventListener('message',({data})=>{if(data.type==='desk')desk.push(data)});localStorage.setItem('kept','yes')})
  await p.click('#desk');await p.click('#follow')
  await p.waitForFunction(()=>desk.length)
  assert.deepEqual(Object.keys(await p.evaluate(()=>desk[0])).sort(),['left','right','scroll','type','typing','x','y'])
  await p.click('#follow')
  await p.reload();await p.waitForSelector('[data-ready]',{timeout:60000})
  assert.equal(await p.evaluate(()=>localStorage.getItem('kept')),'yes')
  assert.deepEqual(errors,[])
  console.log('desk activity, storage, no page errors')
}finally{
  await studio?.close();await viewer.close();blank.close()
}
