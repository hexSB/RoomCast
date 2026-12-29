import {start,view} from './harness.mjs'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import fs from 'node:fs'
import {sampleTab} from './desk-tests/feeds.mjs'
fs.mkdirSync('readouts',{recursive:true})
execFileSync('clang',['-Wall','-framework','CoreGraphics','-framework','CoreFoundation','desk-tests/activity.c','-o','readouts/activity-test'])
const result=execFileSync('readouts/activity-test',['--desk-activity'],{input:'-1920 -240 1 0 9 0\n1600 1200 0 1 0 9\n-160 480 0 0 4 4\n'}).toString().trim().split('\n').map(s=>JSON.parse(s))
assert.deepEqual(result,[
  {x:0,y:0,left:true,right:false,scroll:0,typing:1},
  {x:1,y:1,left:false,right:true,scroll:1,typing:0},
  {x:.5,y:.5,left:false,right:false,scroll:0,typing:0}
])
const record=process.argv.includes('--record')
const {page:p,c,root,url,server,close,errors,outside}=await start({deskTest:true,fixture:true,width:1424,height:939})
const gallery=record?root+'/Gallery/':'readouts/'
const log={},channels=[]
const pass=(k,v=true)=>{log[k]=v;console.log(k,v)}
const wait=t=>p.waitForTimeout(t),click=k=>p.click(k)
const panel=async()=>{if(!await p.isVisible('#deskPanel'))await click('#desk')}
const action=i=>click('[data-screen="'+i+'"] .source')
const mode=(i,m)=>p.waitForSelector('[data-screen="'+i+'"][data-mode="'+m+'"]',{state:'attached',timeout:5300})
const input=({x=.5,y=.5,left=false,right=false,wheel=1,key=1}={})=>server.stdin.write([x*3520-1920,y*1440-240,Number(left),Number(right),wheel,key].join(' ')+'\n')
let live
server.stdout.on('data',v=>channels.push(...v.toString().trim().split('\n')))
async function snap(name){
  await wait(180)
  const data=await live.evaluate(()=>{
    const v=document.querySelector('video'),cn=document.createElement('canvas')
    cn.width=v.videoWidth;cn.height=v.videoHeight;cn.getContext('2d').drawImage(v,0,0)
    return cn.toDataURL('image/png').split(',')[1]
  })
  fs.writeFileSync(gallery+name+'.png',Buffer.from(data,'base64'))
}
// Insets in 1080×608 output coordinates, ordered by physical screen. The
// laptop is almost edge-on in Desk. Avoid all three bezels and the avatar.
const patches={
  across:[[272,280,15,30],[317,222,90,62],[444,181,74,64]],
  keys:[[152,247,131,54],[390,184,205,91],[698,189,168,82]],
  head:[[32,178,146,122],[370,176,320,156],[910,184,148,131]]
}
async function sample(camera='across'){
  await wait(330)
  return live.evaluate(regions=>{
    const v=document.querySelector('video'),cn=document.createElement('canvas')
    cn.width=1080;cn.height=608
    const ctx=cn.getContext('2d',{willReadFrequently:true})
    ctx.drawImage(v,0,0,1080,608)
    return regions.map(region=>{
      const {data,width,height}=ctx.getImageData(...region)
      // Compare the image pattern as well as overall colour. Small blocks
      // suppress capture noise without letting opposite changes cancel out.
      const rgb=new Array(5*5*3).fill(0),counts=new Array(5*5).fill(0)
      for(let y=0;y<height;y++)for(let x=0;x<width;x++){
        const block=Math.floor(y*5/height)*5+Math.floor(x*5/width)
        counts[block]++
        for(let k=0;k<3;k++)rgb[3*block+k]+=data[4*(y*width+x)+k]
      }
      return rgb.map((v,i)=>v/counts[Math.floor(i/3)])
    })
  },patches[camera])
}

function checkPanels(label,artwork,frame,laptop,center){
  const delta=frame.map((tile,i)=>
    tile.reduce((sum,v,j)=>sum+Math.abs(v-artwork[i][j]),0)/tile.length)
  console.log(label,'laptop / center / right RGB differences',delta.map(n=>n.toFixed(1)))
  for(const [i,wantLive] of [laptop,center,false].entries()){
    const where=['laptop','center','right'][i]
    assert(wantLive?delta[i]>18:delta[i]<4,
      label+' '+where+' should show '+(wantLive?'a live tab':'its original picture')+' (difference '+delta[i].toFixed(1)+')')
  }
  // The moving cove has bright water and the spectrum has a dark blue field.
  // Reject black rectangles and verify the two generated sources never swap.
  const mean=(i,k)=>frame[i].filter((_,j)=>j%3===k).reduce((a,b)=>a+b,0)/25
  if(laptop)assert(mean(0,1)>110,label+' laptop did not receive the cove tab')
  if(center)assert(mean(1,2)>75&&mean(1,2)>mean(1,0)+24,label+' center did not receive the spectrum tab')
}

async function checkIndependent(camera,artwork){
  const label={across:'Desk',keys:'POV',head:'Head POV'}[camera]
  for(const i of [0,1]){
    await action(i);await mode(i,'preview');await mode(1-i,'live')
    checkPanels(label+' hidden '+i,artwork,await sample(camera),i!==0,i!==1)
    await action(i);await mode(i,'live')
    checkPanels(label+' restored '+i,artwork,await sample(camera),true,true)
  }
  pass(label+' independent feeds, static right picture')
}
let file
async function startRecording(){
  if(!record)return
  file=fs.createWriteStream(root+'/.build/work/DeskLive.webm')
  await live.exposeFunction('writePart',s=>file.write(Buffer.from(s,'base64')))
  await live.evaluate(()=>{
    let writing=Promise.resolve()
    const recorder=window.recorder=new MediaRecorder(document.querySelector('video').srcObject,{mimeType:'video/webm;codecs=h264',videoBitsPerSecond:19000000})
    recorder.ondataavailable=({data})=>{
      if(data.size)writing=writing.then(()=>new Promise(resolve=>{
        const r=new FileReader();r.onload=()=>writePart(r.result.split(',')[1]).then(resolve);r.readAsDataURL(data)
      }))
    }
    window.done=new Promise(r=>recorder.onstop=()=>writing.then(r))
    recorder.start(450)
  })
}
async function stopRecording(){
  if(!record)return
  await live.evaluate(async()=>{recorder.stop();await done})
  await new Promise(r=>file.end(r))
}
const travel=async(seconds,fn)=>{
  const start=performance.now()
  do{
    const t=(performance.now()-start)/1000
    input(fn(t))
    await wait(30)
  }while(performance.now()-start<seconds*1000)
}
const mouse=t=>({x:.52+.44*Math.sin(t*3.05),y:.49+.45*Math.cos(t*2.3),left:t>.41&&t<.52||t>1.15&&t<1.55,right:t>2.1&&t<2.18,wheel:t>2.31&&t<2.67?.01:2})
const type=t=>({x:.73,y:.37,key:t%.134})
try{
  assert.equal(await p.locator('video').count(),0)
  assert(!await p.isChecked('#follow'))
  assert((await p.locator('#onlyDesk').count())===0)
  assert(await p.evaluate(()=>document.featurePolicy.allowsFeature('display-capture')))
  assert.equal(await p.evaluate(()=>requests.length),0)
  assert.equal((await fetch(url+'desk-input')).status,403)
  for(const headers of [{Origin:'https://example.invalid','Sec-Fetch-Site':'same-origin','x-roomcast':'desk'},{Origin:url.slice(0,-1),'Sec-Fetch-Site':'same-origin'}]){
    assert.equal((await fetch(url+'desk-input',{method:'POST',headers})).status,403)
  }
  assert.deepEqual(channels,[])
  pass('opt-in and request validation')
  await view(p,'across')
  const popup=c.waitForEvent('page')
  await click('#popout');live=await popup
  await live.waitForFunction(()=>document.querySelector('video')?.currentTime>.2)
  assert(!await live.evaluate(()=>document.featurePolicy.allowsFeature('display-capture')))
  const base=await sample()
  await panel()
  await p.check('#follow')
  for(let i=0;i<80&&!channels.length;i++)await wait(30)
  assert.deepEqual(channels,['opened'])
  input()
  await p.waitForSelector('#desk.following',{timeout:3000})
  pass('native data format and loopback input stream')
  const tabs=[]
  for(let i=0;i<2;i++){
    const tab=await sampleTab(c,i===1)
    tabs.push(tab)
    await p.bringToFront()
    await action(i)
    await mode(i,'preview')
    await tab.evaluate(()=>document.title='Live sample')
  }
  const settings=await p.evaluate(()=>{
    window.tracks=Array.from(document.querySelectorAll('.glass video'),v=>v.srcObject.getTracks()[0])
    return tracks.map(t=>[t.kind,t.getSettings().displaySurface,t.getSettings().frameRate])
  })
  assert.deepEqual(settings,[['video','browser',15],['video','browser',15]])
  const preview=await sample()
  checkPanels('Desk preview',base,preview,false,false)
  pass('two real generated-tab captures, preview kept off call',settings)
  await action(0);await mode(0,'live')
  const first=await sample()
  checkPanels('Desk first source',base,first,true,false)
  await action(1);await mode(1,'live')
  const both=await sample()
  checkPanels('Desk both sources',base,both,true,true)
  await snap('DeskLive')
  await p.waitForSelector('#hint',{state:'hidden',timeout:6200})
  await p.screenshot({path:gallery+'DeskControls.png'})
  assert.equal(await p.locator('#liveCount').innerText(),'2 live')
  await checkIndependent('across',base)
  await p.keyboard.press('Escape')
  await view(p,'keys')
  for(const camera of ['keys','head']){
    if(camera==='head')await view(p,camera)
    await panel()
    await mode(0,'live');await mode(1,'live')
    const shown=await sample(camera)
    if(camera==='head')await snap('HeadLive')
    for(const i of [0,1]){await action(i);await mode(i,'preview')}
    const hidden=await sample(camera)
    checkPanels(camera+' retained feeds',hidden,shown,true,true)
    for(const i of [0,1]){await action(i);await mode(i,'live')}
    await checkIndependent(camera,hidden)
    if(camera==='keys')await p.keyboard.press('Escape')
  }
  pass('Live displays persist in fixed and Head POV')
  await p.keyboard.press('Escape')
  await view(p,'across')
  const count=async()=>live.evaluate(()=>document.querySelector('video').getVideoPlaybackQuality().totalVideoFrames)
  const f0=await count(),t0=performance.now()
  await startRecording()
  await travel(record?2.91:.58,mouse)
  await travel(record?1.57:.55,type)
  await snap('DeskTyping')
  await travel(.44,type)
  await view(p,'keys')
  await travel(.61,type)
  await snap('POVTyping')
  await travel(record?1.31:.18,type)
  input({x:.35,y:.91})
  await wait(390)
  await travel(record?3.29:.58,mouse)
  input({x:.88,y:.09,left:true})
  await wait(290)
  await snap('POVLive')
  await travel(record?1.33:.2,mouse)
  if(record){
    await view(p,'across')
    await travel(.55,mouse)
    await travel(1.22,type)
  }
  await stopRecording()
  const fps=(await count()-f0)*1000/(performance.now()-t0)
  assert(fps>14)
  pass('call window fps',Number(fps.toFixed(1)))
  await tabs[0].setViewportSize({width:600,height:720})
  await p.waitForFunction(()=>document.querySelector('.glass video').videoWidth<document.querySelector('.glass video').videoHeight)
  await view(p,'keys')
  await wait(400)
  await p.screenshot({path:'readouts/portrait-source.png'})
  await tabs[0].setViewportSize({width:1280,height:720})
  await view(p,'orbit')
  await wait(300)
  await p.screenshot({path:'readouts/desk-orbit.png'})
  await view(p,'across')
  await p.click('#camera')
  await p.evaluate(()=>settings.visible=true)
  await p.waitForSelector('#status[data-state=tracking]',{timeout:15000})
  input({x:1,y:0,key:0})
  await p.keyboard.press('w')
  await wait(670)
  await p.screenshot({path:'readouts/camera-and-desk.png'})
  await p.click('#camera')
  assert(await p.evaluate(()=>cameras.every(t=>t.readyState==='ended')&&tracks.every(t=>t.readyState==='live')))
  pass('resize, orbit, simultaneous webcam fixture, wave, screens independent of camera')
  await panel()
  for(const width of [755,620,390,330]){
    await p.setViewportSize({width,height:530})
    await wait(90)
    assert(await p.evaluate(()=>['header','#deskPanel'].every(sel=>{const a=document.querySelector(sel);return a.scrollWidth<=a.clientWidth+1})))
    if(width===390)await p.screenshot({path:'readouts/desk-narrow.png'})
  }
  await p.setViewportSize({width:1424,height:939})
  await action(0);await mode(0,'preview')
  checkPanels('Desk hide after resize',base,await sample(),false,true)
  await action(0);await mode(0,'live')
  await click('[data-screen="1"] .remove')
  await mode(1,'idle');await mode(0,'live')
  assert(await p.evaluate(()=>tracks[0].readyState==='live'&&tracks[1].readyState==='ended'))
  checkPanels('Center stopped',base,await sample(),true,false)
  await tabs[1].evaluate(()=>document.title='RoomCast generated source')
  await action(1);await mode(1,'preview')
  await tabs[1].evaluate(()=>document.title='Live sample')
  await p.evaluate(()=>tracks.push(document.querySelector('[data-screen="1"] video').srcObject.getVideoTracks()[0]))
  await action(1);await mode(1,'live')
  checkPanels('Center reconnected',base,await sample(),true,true)
  await tabs[0].close()
  await mode(0,'idle');await mode(1,'live')
  checkPanels('Laptop source closed',base,await sample(),false,true)
  await live.keyboard.press('Shift+Escape')
  await mode(1,'idle')
  checkPanels('Desk all stopped',base,await sample(),false,false)
  assert(await p.evaluate(()=>tracks.every(t=>t.readyState==='ended')))
  assert.equal(await p.locator('.glass video').count(),0)
  assert(!await p.isVisible('#stopScreens'))
  await panel()
  await p.uncheck('#follow')
  for(let i=0;i<75&&channels.length<2;i++)await wait(30)
  assert.deepEqual(channels,['opened','closed'])
  pass('compact layout, hide, source closed, Shift+Esc, reader stopped')
  await p.evaluate(()=>{
    const media=navigator.mediaDevices
    media.getDisplayMedia=async()=>{throw new DOMException('Canceled','NotAllowedError')}
  })
  await action(0);await mode(0,'idle')
  assert(await p.isVisible('#deskHelp.alert'))
  await p.evaluate(()=>{
    const el=document.createElement('canvas')
    window.lateStream=el.captureStream(5)
    navigator.mediaDevices.getDisplayMedia=()=>new Promise(r=>window.finish=()=>r(lateStream))
  })
  await action(0);await mode(0,'pending')
  await p.keyboard.press('Shift+Escape')
  await p.evaluate(()=>finish())
  assert(await p.evaluate(()=>!lateStream.active))
  await panel()
  await p.evaluate(()=>{
    const el=document.createElement('canvas')
    el.getContext('2d').fillRect(0,0,100,100)
    window.lastStream=el.captureStream(5)
    navigator.mediaDevices.getDisplayMedia=async()=>lastStream
  })
  await action(0);await mode(0,'preview')
  await click('#stopScreens')
  assert(await p.evaluate(()=>!lastStream.active))
  await p.reload();await p.waitForSelector('[data-ready]')
  assert(!await p.isChecked('#follow')&&(await p.locator('#onlyDesk').count())===0&&!await p.isVisible('#stopScreens'))
  await panel()
  assert.equal(await p.innerText('[data-screen="1"] .source'),'Choose & show')
  assert.equal(await p.locator('.glass video').count(),0)
  await tabs[1].evaluate(()=>document.title='RoomCast generated source')
  await action(1);await mode(1,'live')
  await action(1);await mode(1,'preview')
  await p.reload();await p.waitForSelector('[data-ready]')
  await panel()
  assert.equal(await p.innerText('[data-screen="1"] .source'),'Reconnect')
  await action(1);await mode(1,'preview')
  await click('[data-screen="1"] .remove')
  await p.reload();await p.waitForSelector('[data-ready]')
  await panel()
  assert.equal(await p.innerText('[data-screen="1"] .source'),'Choose')
  pass('reconnect with saved live and private choices, then forget')
  pass('denial, late chooser rejection and safe defaults on reopen')
  assert.deepEqual(outside,[]);assert.deepEqual(errors,[])
  pass('no remote requests or unhandled errors')
  fs.writeFileSync('readouts/desk-results.json',JSON.stringify(log,null,2))
} catch(e){
  await p.screenshot({path:'readouts/desk-failure.png'}).catch(()=>{})
  throw e
} finally{await close()}
