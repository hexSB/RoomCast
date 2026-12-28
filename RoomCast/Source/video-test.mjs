// Start video end to end: setup prompt, H.264 over loopback, native decode, stop.
import {start,view} from './harness.mjs'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
fs.mkdirSync('readouts',{recursive:true})
execFileSync('clang',['-fobjc-arc','-Wall','-Werror',...['Foundation','AVFoundation','CoreMedia','CoreMediaIO','CoreVideo','CoreGraphics','CoreImage','VideoToolbox','ImageIO'].flatMap(f=>['-framework',f]),'video-tests/native.m','-o','readouts/camera-test'])
const file=n=>path.resolve('readouts/'+n)
const picture=file('camera.png'),count=file('camera-count.txt'),state=file('camera-state.txt')
for(const f of [picture,count])fs.rmSync(f,{force:true})
Object.assign(process.env,{ROOMCAST_CAMERA_PICTURE:picture,ROOMCAST_CAMERA_COUNT:count,ROOMCAST_CAMERA_STATE:state})
fs.writeFileSync(state,'approve')
const {page:p,close,url,errors,outside,server}=await start({videoTest:true,fixture:true})
const log=[]
server.stdout.on('data',d=>log.push(...d.toString().trim().split('\n')))
const text=s=>p.waitForFunction(s=>document.querySelector('#video span').textContent===s,s,{timeout:8000})
const until=async fn=>{for(let i=0;i<100;i++){if(fn())return;await p.waitForTimeout(50)}assert.fail('Timed out: '+fn)}
const frames=()=>Number(fs.readFileSync(count,'utf8').split(' ')[1])
try{
  for(const headers of [{},{Origin:url.slice(0,-1),'Sec-Fetch-Site':'same-origin'},{Origin:'https://example.invalid','Sec-Fetch-Site':'same-origin','x-roomcast':'camera'}])
    for(const at of ['camera','camera/frame','camera/setup'])
      assert.equal((await fetch(url+at,{method:'POST',headers})).status,403)
  await view(p,'face')
  await p.evaluate(()=>settings.visible=true)
  await p.click('#video')
  await p.waitForSelector('#setup:not([hidden])')
  assert.equal(await p.evaluate(()=>requests.length),0) // The webcam stays off during setup.
  await p.screenshot({path:'readouts/video-setup.png'})
  await p.click('#setupOpen')
  await until(()=>log.some(l=>l.startsWith('open x-apple.systempreferences:')))
  console.log('setup prompt')
  fs.writeFileSync(state,'live')
  await text('Stop video')
  assert(!await p.isVisible('#setup'))
  await p.waitForSelector('#status[data-state=tracking]',{timeout:16000})
  await p.waitForFunction(()=>!document.getElementById('hint').hidden&&document.getElementById('hint').textContent.includes('OBS Virtual Camera'))
  await until(()=>fs.existsSync(picture))
  await p.screenshot({path:'readouts/video-live.png'})
  assert(fs.readFileSync(count,'utf8').startsWith('1920x1080 '))
  const from=frames(),t=performance.now()
  await p.waitForTimeout(4000)
  const fps=(frames()-from)*1000/(performance.now()-t)
  console.log('camera fps',fps.toFixed(1))
  assert(fps>24&&fps<33)
  // Compare the decoded colours with the page. This catches a wrong colour matrix.
  const difference=await p.evaluate(async data=>{
    const small=source=>{const c=new OffscreenCanvas(16,9),x=c.getContext('2d');x.imageSmoothingQuality='high';x.drawImage(source,0,0,16,9);return x.getImageData(0,0,16,9).data}
    const image=new Image();image.src=data;await image.decode()
    const sent=small(image),stream=document.querySelector('canvas').captureStream(30),v=document.createElement('video')
    v.muted=true;v.srcObject=stream;await v.play();await new Promise(r=>setTimeout(r,300))
    const shown=small(v);stream.getTracks()[0].stop()
    return sent.reduce((sum,n,i)=>sum+Math.abs(n-shown[i]),0)/(16*9*3)
  },'data:image/png;base64,'+fs.readFileSync(picture).toString('base64'))
  console.log('colour difference',difference.toFixed(1))
  assert(difference<8)
  await p.click('#video');await text('Start video')
  await until(()=>log.includes('closed 0'))
  assert(await p.evaluate(()=>cameras.every(t=>t.readyState==='ended')))
  console.log('stop releases webcam and camera')
  // Reloading must free the camera for the new page.
  await p.click('#video');await text('Stop video')
  await p.reload();await p.waitForSelector('[data-ready]')
  await p.click('#video');await text('Stop video')
  await p.click('#video');await text('Start video')
  fs.writeFileSync(state,'denied')
  await p.click('#video')
  await p.waitForFunction(()=>document.getElementById('hint').textContent.startsWith('Allow RoomCast'))
  await text('Start video')
  for(const width of [860,620,390,330]){
    await p.setViewportSize({width,height:530});await p.waitForTimeout(90)
    assert(await p.evaluate(()=>{const h=document.querySelector('header');return h.scrollWidth<=h.clientWidth+1}),'header overflows at '+width)
  }
  assert.deepEqual(errors,[]);assert.deepEqual(outside,[])
  console.log('reload, denial, narrow layout, no remote requests')
}finally{await close()}
