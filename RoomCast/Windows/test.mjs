// Run on Windows with RoomCast installed: npm install playwright-core, then
// node test.mjs <fixture.js from Source/tracker-tests>. Browsers stay hidden and no real webcam is used.
// A second Edge opens the installed RoomCast Camera, as a video app would.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {chromium} from 'playwright-core'
const app=path.join(process.env.ProgramFiles,'RoomCast')
const server=spawn(path.join(app,'node.exe'),[path.join(app,'server.cjs'),'--serve'],{stdio:['ignore','pipe','inherit'],windowsHide:true,
  env:{...process.env,ROOMCAST_DATA:path.join(process.env.TEMP,'roomcast-test')}})
const url=(await once(server.stdout,'data'))[0].toString().trim()
const blank=http.createServer((q,r)=>{r.setHeader('content-type','text/html');r.end('<video muted playsinline></video>')}).listen(0,'127.0.0.1')
await once(blank,'listening')
const edge=args=>chromium.launch({channel:'msedge',headless:true,args})
const studio=await edge(['--disable-backgrounding-occluded-windows','--disable-renderer-backgrounding','--disable-background-timer-throttling'])
const viewer=await edge(['--use-fake-ui-for-media-stream'])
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
  const small=(page,tag)=>page.evaluate(async tag=>{
    let source=document.querySelector(tag),extra
    if(tag==='canvas'){
      extra=document.createElement('video');extra.muted=true;extra.srcObject=source.captureStream(30)
      await extra.play();await new Promise(r=>setTimeout(r,300));source=extra
    }
    const c=new OffscreenCanvas(16,9),x=c.getContext('2d')
    x.imageSmoothingQuality='high';x.drawImage(source,0,0,16,9)
    extra?.srcObject.getTracks()[0].stop()
    return [...x.getImageData(0,0,16,9).data]
  },tag)
  const light=p=>p.reduce((a,b,i)=>i%4===3?a:a+b,0)/(p.length*.75)
  const until=async(what,fn)=>{for(let i=0;i<80;i++){if(await fn())return;await v.waitForTimeout(100)}assert.fail('Timed out: '+what)}

  // The camera must open before RoomCast runs. Discord may look at it first.
  assert.deepEqual(await watch(),[1920,1080])
  await v.waitForTimeout(500)
  assert(light(await small(v,'video'))<2)
  console.log('opens as black while RoomCast is off')

  const p=await studio.newPage(),errors=[]
  p.on('pageerror',e=>errors.push(e.message))
  await p.addInitScript({content:fs.readFileSync(process.argv[2],'utf8')+'\nObject.assign(window,{requests,cameras,settings})'})
  await p.goto(url)
  await p.waitForSelector('[data-ready]',{timeout:60000})
  console.log('graphics',await p.evaluate(()=>{const gl=document.querySelector('canvas').getContext('webgl2');return gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL)}))
  const text=s=>p.waitForFunction(s=>document.querySelector('#video span').textContent===s,s,{timeout:20000})
  await p.click('[data-view=face]')
  await p.evaluate(()=>settings.visible=true)
  const start=async()=>{const t=Date.now();await p.click('#video');await text('Stop video');console.log('started in',Date.now()-t,'ms')}
  await start()
  await p.waitForFunction(()=>document.getElementById('hint').textContent.includes('RoomCast Camera'))
  await p.waitForSelector('#status[data-state=tracking]',{timeout:20000})
  await until('picture',async()=>light(await small(v,'video'))>40)
  await v.waitForTimeout(1500)
  // The camera repeats its last frame at a steady rate, so count different pictures.
  const fps=await v.evaluate(async()=>{
    const video=document.querySelector('video'),from=video.getVideoPlaybackQuality().totalVideoFrames,t=performance.now()
    await new Promise(r=>setTimeout(r,4000))
    return (video.getVideoPlaybackQuality().totalVideoFrames-from)*1000/(performance.now()-t)
  })
  console.log('camera fps',fps.toFixed(1))
  assert(fps>24&&fps<34)
  const [sent,shown]=[await small(p,'canvas'),await small(v,'video')]
  const difference=sent.reduce((sum,n,i)=>sum+Math.abs(n-shown[i]),0)/(16*9*3)
  console.log('colour difference',difference.toFixed(1))
  await p.screenshot({path:'studio.png'})
  await v.setViewportSize({width:1920,height:1080})
  await v.addStyleTag({content:'body{margin:0}video{width:100vw;height:100vh;display:block}'})
  await v.screenshot({path:'camera.png'})
  assert(difference<8)

  await p.click('#video');await text('Start video')
  await until('dimmed',async()=>light(await small(v,'video'))<60)
  // The viewer still has the camera open here, like Discord during a call.
  await start()
  await until('picture again',async()=>light(await small(v,'video'))>light(shown)*.8)
  console.log('stop and restart during a call')
  await p.reload();await p.waitForSelector('[data-ready]',{timeout:60000})
  await start()
  await p.click('#video');await text('Start video')
  const activity=await p.evaluate(async()=>{
    const stop=new AbortController(),r=await fetch('/desk-input',{method:'POST',headers:{'X-RoomCast':'desk'},signal:stop.signal})
    const {value}=await r.body.pipeThrough(new TextDecoderStream()).getReader().read()
    stop.abort()
    return JSON.parse(value.split('\n')[0])
  })
  assert.deepEqual(Object.keys(activity),['x','y','left','right','scroll','typing'])
  assert.deepEqual(errors,[])
  console.log('reload, desk activity, no page errors')
}finally{
  await studio.close();await viewer.close();server.kill();blank.close()
}
