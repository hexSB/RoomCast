// Exercise the installed Head POV and the private settings without device access.
import {start,view} from './harness.mjs'
import fs from 'node:fs'
import assert from 'node:assert/strict'
const dir='readouts/seat'
fs.mkdirSync(dir,{recursive:true})
const {page:p,c,close,errors,outside}=await start({fixture:true,width:1220,height:850})
const controls=()=>p.evaluate(()=>['comfort','smoothing','turn','tilt'].map(k=>{
  const e=document.getElementById(k)
  return e.type==='checkbox'?e.checked:e.value
}))
const defaults=[true,'62','160','0']
const pose=async (yaw,pitch,roll=0)=>p.evaluate(v=>{window.pose=v},{yaw,pitch,roll})
try{
  await p.evaluate(()=>{
    window.pose={yaw:0,pitch:0,roll:0}
    window.Worker=class{
      postMessage({type,bitmap}){
        if(type==='init')queueMicrotask(()=>this.onmessage({data:{type:'ready'}}))
        if(type==='frame'){bitmap.close();this.onmessage({data:{type:'result',pose}})}
      }
      terminate(){}
    }
    settings.visible=true
  })
  const popup=c.waitForEvent('page')
  await p.click('#popout')
  const live=await popup
  await live.waitForFunction(()=>document.querySelector('video')?.videoWidth===1920&&document.querySelector('video').currentTime>.18)
  assert.deepEqual(await controls(),defaults)
  assert(await p.isHidden('#hold'))
  await view(p,'head')
  await p.click('#camera')
  await p.waitForSelector('#status[data-state=tracking]')
  await p.waitForSelector('#hold')
  await p.keyboard.press('f')
  assert.equal(await p.getAttribute('#hold','aria-pressed'),'true')
  assert.equal(await live.locator('button, #hold, #panel').count(),0)
  await pose(-.48,-.4,-.5)
  await p.waitForTimeout(650)
  await live.screenshot({path:dir+'/held.png'})
  await p.click('#hold')
  assert.equal(await p.getAttribute('#hold','aria-pressed'),'false')
  await p.waitForTimeout(880)
  await live.screenshot({path:dir+'/release.png'})
  await pose(0,0,0)
  await p.keyboard.press('f')
  await p.keyboard.press('r')
  assert.equal(await p.getAttribute('#hold','aria-pressed'),'false')
  console.log('PASS hold, resume, recenter and isolated window')
  await p.click('#prefs')
  await p.waitForTimeout(780)
  for(const width of [1220,1055,952,846,755,726,557,478,390,328]){
    await p.setViewportSize({width,height:width===1220?850:715})
    const layout=await p.evaluate(()=>['footer','nav','header','#povOptions','#panel'].map(q=>{
      const e=document.querySelector(q)
      return e.scrollWidth-e.clientWidth
    }))
    assert(layout.every(n=>n<=1),'Control overflow '+width+' '+JSON.stringify(layout))
    if([1220,726,390].includes(width))await p.screenshot({path:dir+'/settings-'+width+'.png'})
  }
  console.log('PASS Head POV controls at ten widths from 328 to 1220')
  await p.setViewportSize({width:1220,height:850})
  await p.uncheck('#comfort')
  await p.locator('#smoothing').fill('90')
  await p.locator('#turn').fill('190')
  await p.locator('#tilt').fill('-18')
  assert.deepEqual(await controls(),[false,'90','190','-18'])
  assert.deepEqual(await p.locator('#povOptions output').allTextContents(),['90%','1.9×','-18°'])
  await p.waitForTimeout(960)
  await live.screenshot({path:dir+'/lowered.png'})
  await p.click('#resetView')
  assert.deepEqual(await controls(),defaults)
  await p.keyboard.press('Escape')
  for(const [name,yaw,pitch,roll] of [['center',0,0,0],['down',-.125,-.53,0],['right',-1.05,-.71,-.55],['left',1.05,-.71,.54],['up',0,.38,0]]){
    await pose(yaw,pitch,roll)
    await p.waitForTimeout(1320)
    await live.screenshot({path:dir+'/'+name+'.png'})
  }
  await p.click('#prefs')
  await p.uncheck('#comfort')
  await p.locator('#turn').fill('250')
  await p.locator('#tilt').fill('-18')
  await p.keyboard.press('Escape')
  for(const side of [-1,1]){
    await pose(side*1.1,-.72,side*.8)
    await p.waitForTimeout(1460)
    await live.screenshot({path:dir+'/limit'+side+'.png'})
  }
  await p.keyboard.press('f')
  await view(p,'keys')
  assert(await p.isHidden('#hold'))
  await view(p,'head')
  assert.equal(await p.getAttribute('#hold','aria-pressed'),'false')
  await p.click('#camera')
  assert(await p.isHidden('#hold'))
  await p.reload()
  await p.waitForSelector('body[data-ready]')
  assert.deepEqual(await controls(),[false,'62','250','-18'])
  assert.deepEqual(await p.evaluate(()=>requests),[])
  await p.click('#prefs')
  await p.click('#resetView')
  assert.deepEqual(await controls(),defaults)
  assert.deepEqual(errors,[]);assert.deepEqual(outside,[])
  console.log('PASS tilt, sensitivity, smoothing, comfort, extreme looks, reset, local restore and no remote requests')
}finally{await close()}
