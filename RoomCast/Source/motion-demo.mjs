// Play the installed studio with generated numerical head/hand measurements,
// a synthetic local webcam stream and simulated two-monitor activity. Only
// the call window's canvas video is recorded, and only with --record.
import {start,view} from './harness.mjs'
import fs from 'node:fs'
import {execFileSync} from 'node:child_process'
import assert from 'node:assert/strict'
fs.mkdirSync('readouts',{recursive:true})
execFileSync('clang',['-Wall','-framework','CoreGraphics','-framework','CoreFoundation','desk-tests/activity.c','-o','readouts/activity-test'])
const record=process.argv.includes('--record')
const {page:p,c,close,server,root,errors,outside}=await start({fixture:true,deskTest:true,width:1424,height:939})
const evidence=record?root+'/Gallery/':'readouts/'
const file=root+'/.build/work/HeadMotion.webm'
const command=({x=.5,y=.5,left=false,wheel=1,key=1}={})=>{
  server.stdin.write([3520*x-1920,1440*y-240,Number(left),0,wheel,key].join(' ')+'\n')
}
const wait=ms=>p.waitForTimeout(ms)
const pose=object=>p.evaluate(value=>{window.driver=value},object)
let live
async function snap(name){
  await wait(100)
  const png=await live.evaluate(()=>{
    const v=document.querySelector('video'),canvas=document.createElement('canvas')
    canvas.width=v.videoWidth;canvas.height=v.videoHeight
    canvas.getContext('2d').drawImage(v,0,0)
    return canvas.toDataURL().split(',')[1]
  })
  fs.writeFileSync(evidence+name+'.png',Buffer.from(png,'base64'))
}
async function animate(){
  let fileStream=fs.createWriteStream(file)
  await live.exposeFunction('part',data=>fileStream.write(Buffer.from(data,'base64')))
  await live.evaluate(()=>{
    let writing=Promise.resolve()
    const capture=window.capture=new MediaRecorder(document.querySelector('video').srcObject,
      {mimeType:'video/webm;codecs=h264',videoBitsPerSecond:25000000})
    capture.ondataavailable=({data})=>{
      if(data.size)writing=writing.then(()=>new Promise(resolve=>{
        const r=new FileReader();r.onload=()=>part(r.result.split(',')[1]).then(resolve);r.readAsDataURL(data)
      }))
    }
    window.done=new Promise(r=>capture.onstop=()=>writing.then(r))
    capture.start(500)
  })
  const smooth=v=>{v=Math.max(0,Math.min(1,v));return v*v*(3-2*v)}
  const curve=(t,points)=>{
    for(let i=1;i<points.length;i++){
      const [x0,a]=points[i-1],[x1,b]=points[i]
      if(t<=x1)return a+(b-a)*smooth((t-x0)/(x1-x0))
    }
    return points.at(-1)[1]
  }
  const {sin,cos}=Math
  const yaw=[[0,0],[.55,.008],[1.86,.39],[2.38,.38],[4.36,-.416],[4.94,-.394],[6.34,-.144],[7.35,-.116],[8.2,.02],[9.32,.006],[10.12,-.07],[11.75,-.37],[12.64,.05],[13.32,-.12],[14.36,-.42],[15.02,-.58],[16.26,-.215],[17.5,-.09]]
  const pitch=[[0,0],[1.29,.04],[2.14,-.038],[3.13,.081],[4.31,.034],[4.83,.028],[6.32,-.53],[7.3,-.46],[8.27,-.49],[9.25,-.47],[10.4,.064],[11.65,-.052],[12.4,-.225],[13.33,-.18],[14.29,.021],[15.65,.086],[16.85,.016],[17.55,.022]]
  const start=performance.now()
  let idx=0,n=0
  while(true){
    const t=(performance.now()-start)/1000
    if(t>=17.6)break
    if(t>9.65&&idx===0){await p.evaluate(()=>document.querySelector('[data-view=across]').click());idx++}
    if(t>13.4&&idx===1){await p.evaluate(()=>document.querySelector('[data-view=front]').click());idx++}
    const keyboard=t>7.5&&t<9.53||t>11.98&&t<13.57
    const raised=t>14.35&&t<16.49
    const flow=t<7.5?t:t<11.98?t-2.03:t-3.6
    const m=t>13.88?{x:.55,y:.55}:{x:.5+.452*sin(flow*3.12),y:.51+.466*cos(flow*3.92),left:flow%1.49<.118,wheel:t>5.68&&t<5.97?.001:1}
    command(keyboard?{x:.54,y:.52,key:t%.122}:m)
    const rightHand=raised?{x:.415+.093*sin((t-14.64)*9.8),y:1.24+.05*cos(t*9.8),z:-.283+.029*sin(t*5),confidence:1}:
      {x:.142,y:.938+.013*cos(t),z:-.24,confidence:1}
    const motion={yaw:curve(t,yaw),pitch:curve(t,pitch),roll:.043*sin(t*1.93)+.022*sin(t*.79),
      leanX:.039*sin(t*1.47),leanZ:.041*sin(t*1.84),smile:.45+.42*smooth((t-13.5)/.91),
      brow:.13+.29*smooth((t-13.82)/1.34),mouth:t>=14.16&&t<16.12?.05+.29*(.5+.5*sin(t*12.16)):0,rightHand}
    await pose(motion)
    n++
    await wait(Math.max(1,1000*n/60-(performance.now()-start)))
  }
  await live.evaluate(async()=>{capture.stop();await done})
  await new Promise(r=>fileStream.end(r))
  console.log('Demo samples',n)
}
try{
  await p.evaluate(()=>{
    window.driver={}
    window.Worker=class{
      postMessage({type,bitmap}){
        if(type==='init')queueMicrotask(()=>this.onmessage({data:{type:'ready'}}))
        if(type==='frame'){
          bitmap.close()
          this.onmessage({data:{type:'result',pose:structuredClone(window.driver)}})
        }
      }
      terminate(){}
    }
    settings.visible=true
  })
  await p.keyboard.press('8')
  await p.waitForSelector('[data-view=head][aria-pressed=true]')
  assert.deepEqual(await p.evaluate(()=>requests),[])
  await p.click('#camera')
  await p.waitForSelector('#status[data-state=tracking]')
  await p.click('#prefs')
  await p.locator('#turn').fill('210')
  assert.equal(await p.locator('#gain').textContent(),'2.1×')
  await p.locator('#turn').fill('160')
  await p.keyboard.press('Escape')
  await p.click('#desk')
  const connected=new Promise(r=>server.stdout.once('data',r))
  await p.check('#follow')
  await connected;command()
  await p.waitForSelector('#desk.following');await p.keyboard.press('Escape')
  const opened=c.waitForEvent('page')
  await p.click('#popout')
  live=await opened
  await live.waitForFunction(()=>document.querySelector('video')?.currentTime>.27)
  assert.equal(await live.locator('button').count(),0)
  assert.equal(await live.evaluate(()=>document.querySelector('video').srcObject.getAudioTracks().length),0)
  await snap('HeadCenter')
  for(const [name,yaw,pitch] of [['Left',.39,-.032],['Right',-.38,.009],['Down',-.126,-.51]]){
    await pose({yaw,pitch});await wait(860)
    await snap('Head'+name)
  }
  command({x:.8,y:.38,key:0})
  await wait(370)
  await snap('HeadTyping')
  await view(p,'front')
  await pose({yaw:-.46,pitch:.08,roll:-.04,smile:.8,rightHand:{x:.42,y:1.257,z:-.29,confidence:1}})
  command()
  await wait(980)
  await snap('Gesture')
  await pose({})
  await view(p,'head')
  await wait(510)
  if(record)await animate()
  await p.click('#camera')
  assert(await p.evaluate(()=>cameras.every(t=>t.readyState==='ended')))
  await p.click('#desk');await p.uncheck('#follow')
  assert.deepEqual(errors,[]);assert.deepEqual(outside,[])
  console.log('PASS angle 8, sensitivity, separated video and generated motion')
}finally{await close()}
if(record)execFileSync('ffmpeg',['-loglevel','error','-y','-i',file,'-vf','fps=60,scale=out_color_matrix=bt709','-pix_fmt','yuv420p','-c:v','libx264','-preset','fast','-crf','16','-colorspace','bt709','-color_trc','bt709','-color_primaries','bt709','-movflags','+faststart','-an',evidence+'Head-motion.mp4'])
