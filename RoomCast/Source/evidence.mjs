import fs from 'node:fs'
import {start,view} from './harness.mjs'
import assert from 'node:assert/strict'
const {page:p,c,close,root,outside,errors}=await start({width:1424,height:939})
const gallery=root+'/Gallery/'
const wait=ms=>p.waitForTimeout(ms)
async function snap(which,live){
  const data=await live.evaluate(()=>{
    const v=document.querySelector('video'), f=document.createElement('canvas')
    f.width=v.videoWidth;f.height=v.videoHeight;f.getContext('2d').drawImage(v,0,0)
    return f.toDataURL('image/png').split(',')[1]
  })
  fs.writeFileSync(gallery+which+'.png',Buffer.from(data,'base64'))
}
try{
  await wait(90)
  await p.screenshot({path:gallery+'Controls.png'})
  const popup=c.waitForEvent('page')
  await p.click('#popout')
  const live=await popup
  await live.waitForFunction(()=>document.querySelector('video')?.videoWidth===1920&&document.querySelector('video').currentTime>.1)
  const path=root+'/.build/work/Showcase.webm'
  const stream=fs.createWriteStream(path)
  await live.exposeFunction('savePart',payload=>stream.write(Buffer.from(payload,'base64')))
  await live.evaluate(()=>{
    const recording=window.recorder=new MediaRecorder(document.querySelector('video').srcObject,{mimeType:'video/webm;codecs=vp9',videoBitsPerSecond:14500000})
    let writing=Promise.resolve()
    recording.ondataavailable=({data})=>{
      if(!data.size)return
      writing=writing.then(()=>new Promise(r=>{
        const reader=new FileReader()
        reader.onload=()=>{savePart(reader.result.split(',')[1]).then(r)}
        reader.readAsDataURL(data)
      }))
    }
    window.done=new Promise(resolve=>recording.onstop=()=>writing.then(resolve))
    recording.start(400)
  })
  await wait(1580)
  await snap('Studio',live)
  await wait(1330)
  await view(p,'across');await wait(680);await snap('Desk',live);await wait(1450)
  await view(p,'keys');await wait(630);await snap('POV',live);await wait(1470)
  await view(p,'face');await wait(530);await snap('Portrait',live)
  await p.keyboard.press('w');await wait(764);await snap('Wave',live);await wait(1520)
  await view(p,'wide');await wait(570);await snap('Wide',live);await wait(1580)
  await view(p,'room');await wait(630);await snap('Room',live);await wait(1500)
  await view(p,'front');await wait(1830)
  await live.evaluate(async()=>{recorder.stop();await done})
  stream.end()
  await view(p,'orbit')
  await p.mouse.move(600,530)
  await p.mouse.down()
  await p.mouse.move(559,535,{steps:16});await p.mouse.up()
  await wait(860);await snap('Orbit',live)
  console.log('DONE',await live.evaluate(()=>[document.querySelector('video').currentTime,document.querySelector('video').getVideoPlaybackQuality().totalVideoFrames]),errors,outside)
  assert.equal(outside.length,0);assert.equal(errors.length,0)
}finally{await close()}
