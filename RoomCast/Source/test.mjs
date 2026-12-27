import {start,view} from './harness.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
const {page:p,c,close,root,url,errors,outside}=await start({fixture:true})
const data={},log=(key,val=true)=>{data[key]=val;console.log(key,val)}
const status=async s=>p.waitForSelector('#status[data-state='+s+']',{timeout:16000})
const prefs=async()=>{if(!await p.locator('#panel').isVisible())await p.click('#prefs')}
try{
 assert.equal(await p.evaluate(()=>requests.length),0);log('noStartCamera')
 const popup=c.waitForEvent('page')
 await p.click('#popout')
 const live=await popup
 await live.waitForFunction(()=>document.querySelector('video')?.videoWidth===1920&&document.querySelector('video').currentTime>.18,undefined,{timeout:8000})
 log('output',await live.evaluate(()=>[document.title,document.body.innerText,document.querySelector('video').srcObject.getVideoTracks()[0].getSettings().width]))
 assert.equal(await live.locator('button').count(),0)
 assert.equal(await live.locator('video').count(),1)
 assert.equal(await p.locator('video').count(),0)
 await live.screenshot({path:'readouts/clean.png'})
 await view(p,'face')
 await p.click('#camera')
 await status('searching')
 await p.evaluate(()=>settings.visible=true)
 await status('tracking')
 const first=await p.evaluate(()=>requests)
 assert.equal(first.length,1);assert.equal(first[0].audio,false)
 log('localCameraWorker',first[0].video)
 await p.waitForTimeout(540)
 await p.evaluate(()=>Object.assign(settings,{angle:.32,x:30,left:true,speak:true}))
 await p.waitForTimeout(950)
 await live.screenshot({path:'readouts/synthetic.png'})
 await p.keyboard.press('r')
 await p.waitForTimeout(480)
 await p.evaluate(()=>Object.assign(settings,{angle:0,x:0,left:false,speak:false}))
 await p.waitForTimeout(540)
 log('liveFPS',await live.evaluate(async()=>{
   const v=document.querySelector('video'),before=v.getVideoPlaybackQuality().totalVideoFrames
   await new Promise(r=>setTimeout(r,2000))
   return (v.getVideoPlaybackQuality().totalVideoFrames-before)/2
 }))
 await p.evaluate(()=>settings.visible=false)
 await status('searching')
 await p.click('#camera')
 await status('stopped')
 assert(await p.evaluate(()=>cameras.every(t=>t.readyState==='ended')))
 await p.evaluate(()=>mode='deny')
 await p.click('#camera')
 await status('error')
 assert(await p.locator('#hint').isVisible())
 await p.evaluate(()=>{mode='canvas';settings.visible=true})
 await p.click('#camera')
 await status('tracking')
 await p.click('#camera')
 log('cameraOffDenyRestart')
 await prefs()
 await p.uncheck('#hands')
 await p.uncheck('#demo')
 for(const n of [1280,3840,2560,1920]){
   await p.selectOption('#quality',String(n))
   await live.waitForFunction(w=>document.querySelector('video').videoWidth===w,n,{timeout:8000})
   log('quality'+n)
 }
 await p.keyboard.press('Escape')
 for(const v of ['front','face','across','keys','wide','room','orbit','head']){
   await view(p,v)
   await p.keyboard.press('w')
   await p.waitForTimeout(260)
   if(v==='orbit'){
     await p.mouse.move(632,300)
     await p.mouse.down()
     await p.mouse.move(396,295,{steps:8})
     await p.mouse.up()
   }
 }
 log('eightAnglesWaveAndOrbit')
 await p.keyboard.press('h')
 assert(!await p.locator('footer').isVisible())
 await p.keyboard.press('Escape')
 assert(await p.locator('footer').isVisible())
 await live.close()
 await p.waitForFunction(()=>!document.getElementById('popout').classList.contains('open'))
 const wait=c.waitForEvent('page')
 await p.click('#popout')
 const again=await wait
 await again.waitForFunction(()=>document.querySelector('video')?.currentTime>.15,undefined,{timeout:8000})
 log('reopenedWindow')
 await p.close()
 await new Promise(res=>setTimeout(res,500))
 assert(again.isClosed())
 assert.equal(errors.length,0)
 assert.equal(outside.length,0)
 log('noRemoteRequests',true)
 log('noRuntimeErrors',true)
 fs.writeFileSync('readouts/test.json',JSON.stringify(data,null,2))
}finally{await close()}
