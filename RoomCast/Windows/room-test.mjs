// Imports a room into the Windows app and restarts it. The camera does not need to be installed.
// node room-test.mjs <room.glb with six screens from Source/room-test.mjs> [app folder]
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {launch} from './launch.mjs'
const file=process.argv[2],app=process.argv[3]??path.join(process.env.ProgramFiles,'RoomCast')
const cards=async(p,n)=>{
  await p.waitForSelector('[data-ready]',{timeout:60000})
  await p.waitForFunction(n=>document.querySelectorAll('.monitor').length===n,n,{timeout:60000})
}
let studio=await launch(app)
try{
  let p=studio.page
  const errors=[]
  p.on('pageerror',e=>errors.push(e.message))
  await cards(p,2)
  await p.setInputFiles('#roomFile',{name:'junk.glb',mimeType:'',buffer:Buffer.from('not a room at all')})
  await p.waitForFunction(()=>document.getElementById('hint').textContent.includes('could not be used'))
  // A synthetic screen exercises the real WebView profile without reading a desktop.
  await p.evaluate(()=>{
    window.beforeImport=document.getElementById('render')
    navigator.mediaDevices.getDisplayMedia=async()=>{
      const source=document.createElement('canvas')
      const ctx=source.getContext('2d')
      setInterval(()=>ctx.fillRect(0,0,100,100),100)
      const stream=source.captureStream(10)
      window.original=stream.getVideoTracks()[0]
      original.getSettings=()=>({displaySurface:'monitor'})
      return stream
    }
  })
  await p.click('#desk')
  await p.click('[data-screen="0"] .source')
  await p.locator('.displayOption').last().click()
  await p.waitForSelector('[data-mode=preview]')
  await p.click('[data-screen="0"] .source')
  await p.waitForSelector('[data-mode=live]')
  await p.setInputFiles('#roomFile',file)
  await cards(p,6)
  assert(await p.evaluate(()=>window.beforeImport===document.getElementById('render')))
  assert(await p.evaluate(()=>original===document.querySelector('.glass video').srcObject.getVideoTracks()[0]&&original.readyState==='live'))
  assert.equal(await p.innerText('#liveCount'),'1 live')
  const name=path.basename(file,'.glb')
  await p.waitForFunction(n=>document.getElementById('room').value===n,name)
  await p.waitForTimeout(6000) // The forced close below would lose a setting that is not on disk yet.
  assert.deepEqual(errors,[])
  await studio.close(true)
  studio=await launch(app,[],studio.data)
  p=studio.page
  await cards(p,6)
  assert.equal(await p.locator('#room option').count(),2)
  assert.equal(await p.locator('.glass video').count(),0)
  assert.equal(await p.textContent('[data-screen="0"] .source'),'Choose & show')
  await p.screenshot({path:'windows-room.png'})
  await p.evaluate(()=>window.beforeSwitch=document.getElementById('render'))
  await p.selectOption('#room','')
  await cards(p,2)
  await p.selectOption('#room',name)
  await cards(p,6)
  assert(await p.evaluate(()=>window.beforeSwitch===document.getElementById('render')))
  console.log('PASS a room imports, survives a restart and switches both ways without reloading')
}finally{await studio.close()}
