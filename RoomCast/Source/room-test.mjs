// Import, validation, screen mapping and what is remembered after reopening.
import {start,view,importRoom,showCards} from './harness.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'roomcast-rooms-'))
const data=path.join(dir,'data')

// A GLB of flat quads. The whole room is moved and turned to prove that the
// seat marker, not the file's origin, decides where the avatar sits.
function room(name,change=x=>x){
  const quads=change([
    {name:'Floor',at:[0,0,0],size:[5,5],pitch:-90,color:[.5,.4,.35],baked:true},
    {name:'Wall',at:[0,1.4,-1.6],size:[5,2.8],color:[.35,.4,.6]},
    {name:'Desk',at:[0,.769,-.67],size:[1.75,.73],pitch:-90,color:[.7,.5,.3]},
    {name:'RoomCast_Screen_1',at:[-.6,1.05,-.75],size:[.5,.3],yaw:20,color:[.1,.1,.1]},
    {name:'RoomCast_Screen_2',at:[.15,1.1,-.85],size:[.7,.4],color:[.1,.1,.1]}
  ])
  const quat=(yaw=0,pitch=0)=>{
    const [y,p]=[yaw,pitch].map(d=>d*Math.PI/360)
    return [Math.cos(y)*Math.sin(p),Math.sin(y)*Math.cos(p),-Math.sin(y)*Math.sin(p),Math.cos(y)*Math.cos(p)]
  }
  const nodes=quads.map((q,i)=>({name:q.name,mesh:i,translation:q.at,rotation:quat(q.yaw,q.pitch),scale:[...q.size,1]}))
  if(name!=='no-seat')nodes.push({name:'RoomCast_Seat'})
  nodes.push({name:'RoomCast_Camera_wide',camera:0,translation:[0,1.4,2]})
  nodes.push({name:'Turned',children:nodes.map((_,i)=>i),translation:[7,1,-3],rotation:quat(130)})
  const bin=Buffer.from(new Float32Array([-.5,-.5,0,.5,-.5,0,.5,.5,0,-.5,-.5,0,.5,.5,0,-.5,.5,0]).buffer)
  let json=JSON.stringify({asset:{version:'2.0'},extensionsUsed:['KHR_materials_unlit'],scene:0,scenes:[{nodes:[nodes.length-1]}],nodes,
    cameras:[{type:'perspective',perspective:{yfov:.9,znear:.1}}],
    meshes:quads.map((_,i)=>({primitives:[{attributes:{POSITION:0},material:i}]})),
    materials:quads.map(q=>({pbrMetallicRoughness:{baseColorFactor:[...q.color,1],metallicFactor:0},...(q.baked?{extensions:{KHR_materials_unlit:{}}}:{})})),
    accessors:[{bufferView:0,componentType:5126,count:6,type:'VEC3',min:[-.5,-.5,0],max:[.5,.5,0]}],
    bufferViews:[{buffer:0,byteLength:bin.length}],buffers:[{byteLength:bin.length}]})
  json=json.padEnd(Math.ceil(json.length/4)*4)
  const words=(...n)=>Buffer.from(new Uint32Array(n).buffer)
  const file=path.join(dir,name+'.glb')
  fs.writeFileSync(file,Buffer.concat([words(0x46546c67,2,28+json.length+bin.length,json.length,0x4e4f534a),
    Buffer.from(json),words(bin.length,0x004e4942),bin]))
  return file
}
// Middle of each card's colour, as fractions of the picture.
const cards=p=>p.evaluate(()=>new Promise(done=>{
  const canvas=document.getElementById('render'),copy=new OffscreenCanvas(320,180)
  const ctx=copy.getContext('2d',{willReadFrequently:true})
  const track=canvas.captureStream().getVideoTracks()[0],video=document.createElement('video')
  video.muted=true;video.srcObject=new MediaStream([track])
  video.requestVideoFrameCallback(()=>{
    ctx.drawImage(video,0,0,320,180);track.stop()
    const {data}=ctx.getImageData(0,0,320,180),sums=[[0,0,0],[0,0,0]]
    for(let i=0;i<data.length;i+=4){
      const [r,g,b]=data.subarray(i,i+3),s=r>200&&b>200&&g<70?sums[0]:g>200&&r<70&&b<70?sums[1]:null
      if(s){s[0]++;s[1]+=i/4%320;s[2]+=Math.floor(i/1280)}
    }
    done(sums.map(([n,x,y])=>({n,x:x/n/320,y:y/n/180})))
  })
  video.play()
}))
const saved=()=>JSON.parse(fs.readFileSync(path.join(data,'settings.json'),'utf8'))
async function switchRoom(p,name){
  await p.evaluate(()=>window.beforeSwitch=document.querySelector('#render'))
  await p.selectOption('#room',name)
  await p.waitForSelector('#room:enabled')
  assert.equal(await p.inputValue('#room'),name)
  assert(await p.evaluate(()=>window.beforeSwitch===document.querySelector('#render')))
}
let studio=await start({data,fixture:true})
try{
  let p=studio.page
  const refuse=async(name,change,text)=>assert.match(await importRoom(p,room(name,change)),text,name)
  const without=n=>q=>q.filter(x=>x.name!==n)
  const edit=(n,with_)=>q=>q.map(x=>x.name===n?{...x,...with_}:x)
  await refuse('no-seat',undefined,/no RoomCast_Seat/)
  await refuse('no-screen',q=>q.filter(x=>!x.name.startsWith('RoomCast_')),/no RoomCast_Screen_1/)
  await refuse('gap',without('RoomCast_Screen_1'),/RoomCast_Screen_2 is out of order/)
  await refuse('copy',edit('RoomCast_Screen_2',{name:'RoomCast_Screen_1.001'}),/1\.001 is out of order/)
  await refuse('backwards',edit('RoomCast_Screen_2',{yaw:180}),/faces away/)
  await refuse('flat',edit('RoomCast_Screen_2',{pitch:-90}),/lying flat/)
  await refuse('huge',edit('RoomCast_Screen_2',{size:[70,40]}),/Build the room in metres/)
  const junk=path.join(dir,'junk.glb')
  fs.writeFileSync(junk,'not a room at all, just text')
  assert.match(await importRoom(p,junk),/could not be used/)
  assert(!fs.existsSync(path.join(data,'Rooms')))
  console.log('PASS broken rooms are refused and nothing is saved')

  await view(p,'wide')
  const popup=studio.c.waitForEvent('page')
  await p.click('#popout')
  const live=await popup
  await live.waitForFunction(()=>document.querySelector('video')?.currentTime>.1)
  await live.evaluate(()=>window.track=document.querySelector('video').srcObject.getVideoTracks()[0])
  await p.evaluate(()=>settings.visible=true)
  await p.click('#camera')
  await p.waitForSelector('#status[data-state=tracking]')
  await showCards(p)
  await p.evaluate(()=>window.oldTracks=Array.from(document.querySelectorAll('.glass video'),v=>v.srcObject.getVideoTracks()[0]))
  assert.equal(await importRoom(p,room('My room!')),undefined)
  const sameTracks=()=>p.evaluate(()=>oldTracks.every((t,i)=>t.readyState==='live'&&
    t===document.querySelectorAll('.glass video')[i].srcObject.getVideoTracks()[0]))
  assert(await sameTracks())
  assert.equal(await p.innerText('#liveCount'),'2 live')
  assert(await p.isVisible('[data-view=wide][aria-pressed=true]'))
  assert(await p.evaluate(()=>cameras.length===1&&cameras[0].readyState==='live'))
  assert(await live.evaluate(()=>track.readyState==='live'&&track===document.querySelector('video').srcObject.getVideoTracks()[0]))
  await live.close()
  await p.click('#camera')
  console.log('PASS same camera, output track and view after import, same live display tracks')
  assert.equal(saved().room,'My room-')
  // The same name in other capitals replaces the room and keeps its spelling.
  assert.equal(await importRoom(p,room('my ROOM!')),undefined)
  assert.equal(saved().room,'My room-')
  assert.equal(await p.inputValue('#room'),'My room-')
  assert(await p.isVisible('header #room'))
  assert.deepEqual(await p.locator('.monitor strong').allTextContents(),['Screen 1','Screen 2'])
  assert(await sameTracks())
  await view(p,'wide')
  const [one,two]=await cards(p)
  // Camera at (0,1.4,2), 0.9 rad tall. Project the authored screen centres.
  const expected=(x,y,z)=>{
    const h=2*Math.tan(.45)*(2-z)
    return {x:.5+x/(h*16/9),y:.5-(y-1.4)/h}
  }
  for(const [seen,want] of [[one,expected(-.6,1.05,-.75)],[two,expected(.15,1.1,-.85)]]){
    assert(seen.n>150,'card not visible '+JSON.stringify(seen))
    // The black digit and the avatar shift the colour centre a little.
    assert(Math.hypot(seen.x-want.x,seen.y-want.y)<.05,JSON.stringify({seen,want}))
  }
  await p.click('#desk')
  await p.click('[data-screen="1"] .source')
  await switchRoom(p,'')
  assert.equal(await p.innerText('#liveCount'),'1 live')
  assert.equal(await p.getAttribute('[data-screen="1"]','data-mode'),'preview')
  await switchRoom(p,'My room-')
  assert(await sameTracks())
  assert.equal((await cards(p))[1].n,0)
  await p.click('[data-screen="1"] .source')
  await p.click('#deskDismiss')
  console.log('PASS private previews stay private while live screens follow the room')
  for(const name of ['front','face','across','keys','room','orbit','head'])await view(p,name)
  // Scrolling at a screen in Orbit keeps going until the camera is through it, and back out again.
  await view(p,'orbit')
  const aim=(await cards(p))[1],box=await p.locator('#render').boundingBox()
  assert(aim.n>150,'card not visible in Orbit')
  await p.mouse.move(box.x+aim.x*box.width,box.y+aim.y*box.height)
  const scroll=async(times,by)=>{for(let i=0;i<times;i++){await p.mouse.wheel(0,by);await p.waitForTimeout(16)}await p.waitForTimeout(400)}
  await scroll(120,-100)
  assert.equal((await cards(p))[1].n,0,'Orbit stopped in front of the screen')
  await scroll(120,100)
  assert((await cards(p))[1].n>0,'Orbit did not come back')
  await p.click('#prefs')
  await p.check('#darkRoom')
  await p.waitForTimeout(300)
  await p.screenshot({path:'readouts/room-settings.png'})
  console.log('PASS both screens sit where the file marks them, in a moved and turned room')

  for(const [url,options] of [
    ['rooms/list',{method:'POST',headers:{'x-roomcast':'rooms'}}],
    ['rooms/use?name=',{method:'POST',headers:{'x-roomcast':'rooms',Origin:'https://example.invalid','Sec-Fetch-Site':'cross-site'}}]
  ])assert.equal((await fetch(studio.url+url,options)).status,403)
  const status=(url,body)=>p.evaluate(async([u,b])=>(await fetch(u,{method:'POST',headers:{'X-RoomCast':'rooms'},body:b})).status,[url,body])
  for(const name of ['../escape','.hidden','a/b',''])
    assert.equal(await status('/rooms/import?name='+encodeURIComponent(name),'glTF'.padEnd(40)),400,name)
  assert.equal(await status('/rooms/import?name=text','x'.repeat(40)),415)
  assert.equal(await status('/rooms/use?name=missing'),404)
  assert.equal(await status('/rooms/display?slot=1&name=DELL'),204)
  assert.equal(await status('/rooms/display?slot=16&name=DELL'),400)
  assert.deepEqual(saved(),{room:'My room-',displays:{'':['','DELL',...Array(14).fill('')]}})
  assert.deepEqual(fs.readdirSync(path.join(data,'Rooms')),['My room-.glb'])
  console.log('PASS request checks and names')

  await p.close() // Let the studio release its active captures before closing Chrome.
  await studio.close()
  studio=await start({data})
  p=studio.page
  assert.equal(await p.inputValue('#room'),'My room-')
  assert.equal(await p.locator('.monitor strong').first().textContent(),'Screen 1')
  console.log('PASS the room is still there after closing RoomCast')

  // Files dragged in from the desktop, as the browser itself delivers them.
  const cdp=await studio.c.newCDPSession(p)
  const drag=(type,file)=>cdp.send('Input.dispatchDragEvent',{type,x:600,y:400,data:{items:[],files:[file],dragOperationsMask:1}})
  const dropped=file=>importRoom(p,file,async()=>{for(const type of ['dragEnter','dragOver','drop'])await drag(type,file)})
  const good=room('Dropped')
  await drag('dragEnter',good);await drag('dragOver',good)
  await p.waitForSelector('#drop',{state:'visible'})
  await p.screenshot({path:'readouts/room-drop.png'})
  await p.dispatchEvent('#render','dragleave')
  assert(await p.isHidden('#drop'))
  // A cancelled drag may not say so. The next mouse movement clears it.
  await drag('dragOver',good)
  await p.waitForSelector('#drop',{state:'visible'})
  await drag('dragCancel',good)
  await p.mouse.move(500,300)
  await p.waitForSelector('#drop',{state:'hidden'})
  const text=path.join(dir,'notes.txt')
  fs.writeFileSync(text,'not a room')
  assert.match(await dropped(text),/could not be used/)
  assert(await p.isHidden('#drop'))
  assert.equal(await dropped(good),undefined)
  assert.equal(saved().room,'Dropped')
  assert.equal(await p.inputValue('#room'),'Dropped')
  console.log('PASS a room dropped on the window is imported')

  // One screen, seven, then the most allowed, each with its own source.
  const only=n=>q=>[...q.filter(x=>!x.name.startsWith('RoomCast_')),...Array.from({length:n},(_,i)=>
    ({name:'RoomCast_Screen_'+(i+1),at:[(i-(n-1)/2)*.4,1.1,-.85],size:[.36,.22],color:[.1,.1,.1]}))]
  // For monitor-tests/many-screens.cjs, which needs Electron.
  fs.copyFileSync(room('screens-6',only(6)),'readouts/screens-6.glb')
  for(const n of [1,7,16]){
    assert.equal(await importRoom(p,room('screens-'+n,only(n))),undefined)
    assert.equal(await p.locator('.monitor').count(),n)
    await showCards(p)
    assert.equal(await p.innerText('#liveCount'),n+' live')
    await p.click('#prefs');await p.setChecked('#darkRoom',true);await p.click('#dismiss')
    for(const name of ['front','head','orbit','wide'])await view(p,name)
    await p.click('#desk')
    await p.screenshot({path:'readouts/screens-'+n+'.png'})
    if(n>1){
      await p.evaluate(()=>window.allTracks=Array.from(document.querySelectorAll('.glass video'),v=>v.srcObject.getVideoTracks()[0]))
      await switchRoom(p,'screens-1')
      assert.equal(await p.innerText('#liveCount'),'1 live')
      assert(await p.isVisible('#extraScreens'))
      if(n===7){
        await switchRoom(p,'screens-7')
        assert.equal(await p.innerText('#liveCount'),'7 live')
        await p.waitForFunction(()=>Array.from(document.querySelectorAll('.glass video')).every(v=>!v.paused))
        assert(await p.evaluate(()=>allTracks.every((t,i)=>t===document.querySelectorAll('.glass video')[i].srcObject.getVideoTracks()[0])))
      }
    }
    await p.keyboard.press('Shift+Escape')
    assert(await p.isHidden('#liveCount'))
    if(n>1)assert(await p.evaluate(()=>allTracks.every(t=>t.readyState==='ended')))
  }
  assert.match(await importRoom(p,room('screens-17',only(17))),/up to 16/)
  await switchRoom(p,'My room-')
  await view(p,'orbit')
  await switchRoom(p,'')
  assert(await p.isChecked('#darkRoom'))
  assert(await p.isVisible('[data-view=orbit][aria-pressed=true]'))
  await switchRoom(p,'My room-')
  console.log('PASS rooms with one, seven and 16 screens')

  // The paired Equibop pages, with generated displays in place of real ones.
  async function equibop(check){
    const server=spawn(process.execPath,['monitor-tests/server.cjs','--equibop'],{stdio:['pipe','pipe','inherit'],
      env:{...process.env,TEST_RC_DATA:data,TEST_RC_RESOURCES:path.resolve('../RoomCast.app/Contents/Resources'),
        TEST_RC_FIXTURES:path.resolve('../Equibop/Checks/Displays'),TEST_RC_OWNER:'1',TEST_RC_PID:'1',
        ROOMCAST_EQUIBOP_WINDOW:'1',ROOMCAST_EQUIBOP_PID:'1'}})
    const context=await studio.b.newContext()
    try{
      const {port,ticket}=JSON.parse((await once(server.stdout,'data'))[0]),origin='http://127.0.0.1:'+port
      await context.route('**/*',r=>r.continue({headers:{...r.request().headers(),'X-RoomCast-Session':ticket}}))
      const [control,clean]=await Promise.all([context.newPage(),context.newPage()])
      const drawn=clean.waitForResponse(origin+'/room.glb')
      await Promise.all([control.goto(origin+'/control'),clean.goto(origin+'/clean')])
      assert.equal(await control.evaluate(()=>roomCastReady),true)
      assert.equal((await drawn).status(),200)
      assert.equal(await clean.evaluate(async()=>{
        const key=document.querySelector('meta[name=roomcast-monitor]').content
        return (await fetch('/rooms/list',{method:'POST',headers:{'X-RoomCast':'rooms','X-RoomCast-Monitor':key}})).status
      }),403)
      await check(control,clean)
    }finally{await context.close();server.stdin.end()}
  }
  const mode=(p,i,m)=>p.waitForSelector('[data-screen="'+i+'"][data-mode='+m+']',{state:'attached',timeout:15000})
  await equibop(async p=>{
    await p.click('#desk')
    for(const i of [0,1]){
      await mode(p,i,'idle')
      await p.click('[data-screen="'+i+'"] .source')
      await p.click('.displayOption >> nth=0')
      await mode(p,i,'preview')
    }
  })
  // The external display may go on any screen of an imported room.
  const external={key:'00000000-0000-0000-0000-000000000202',shown:false}
  assert.deepEqual(saved().displays['My room-'].slice(0,3),[external,external,''])
  assert.equal(saved().displays[''][1],'DELL')
  await equibop(async p=>{
    for(const i of [0,1])await mode(p,i,'preview')
    assert(await p.isHidden('#liveCount'))
    await p.click('#desk')
    await p.click('[data-screen="0"] .remove')
    await mode(p,0,'idle')
  })
  assert.deepEqual(saved().displays['My room-'].slice(0,2),['',external])
  console.log('PASS Equibop draws the same room and reopens displays as private previews only')

  await equibop(async(p,clean)=>{
    await mode(p,1,'preview')
    await view(p,'wide')
    await p.click('#desk')
    await p.check('#follow')
    await p.waitForSelector('#desk.following')
    const shared=clean.waitForResponse(r=>r.url().includes('/monitors/live/'))
    await p.click('[data-screen="1"] .source')
    await mode(p,1,'live')
    assert((await shared).ok())
    await clean.evaluate(()=>window.original=document.querySelector('#render'))
    // A failure in just the renderer leaves the previous scene and approvals intact.
    await clean.route('**/pending.glb',r=>r.fulfill({status:404}),{times:1})
    assert.match(await importRoom(p,room('Refused')),/could not be used/)
    assert.equal(saved().room,'My room-')
    assert(!fs.existsSync(path.join(data,'Rooms','Refused.glb')))
    await mode(p,1,'live')
    await p.evaluate(()=>{window.originalPreview=document.querySelector('.glass canvas')})
    await switchRoom(p,'')
    await mode(p,1,'live')
    assert.equal(await p.innerText('#liveCount'),'1 live')
    assert.equal(await p.locator('.monitor strong').first().textContent(),'Laptop')
    await p.click('[data-screen="0"] .source')
    assert.match(await p.innerText('.displayOption'),/Retina/)
    await p.click('#deskDismiss')
    assert((await cards(clean))[0].n<100)
    await clean.screenshot({path:'readouts/share-bedroom.png'})
    const brightWall=q=>edit('Wall',{color:[1,0,1],baked:true})(only(6)(q))
    assert.equal(await importRoom(p,room('Shared',brightWall)),undefined)
    assert.equal(await p.locator('.monitor').count(),6)
    assert((await cards(clean))[0].n>5000,'the shared canvas did not switch to the magenta room')
    await clean.screenshot({path:'readouts/share-import.png'})
    await switchRoom(p,'My room-')
    assert((await cards(clean))[0].n<100,'the shared canvas did not switch back')
    await mode(p,1,'live')
    assert(await p.evaluate(()=>originalPreview===document.querySelector('.glass canvas')))
    assert(await p.isChecked('#follow'))
    assert(await p.isVisible('[data-view=wide][aria-pressed=true]'))
    assert(await clean.evaluate(()=>original===document.querySelector('#render')))
    assert.equal(saved().room,'My room-')
  })
  console.log('PASS Equibop room changes keep both pages open, roll back failed loads and retain approved displays')

  await equibop(async p=>{
    await mode(p,1,'live')
    await p.click('#desk')
    await p.click('[data-screen="1"] .source')
    await mode(p,1,'preview')
    await p.waitForTimeout(200)
  })
  await equibop(async p=>{
    await mode(p,1,'preview')
    await p.click('#stopScreens')
    await mode(p,1,'idle')
    await p.waitForTimeout(200)
  })
  assert(saved().displays['My room-'][1].paused)
  console.log('PASS Equibop restores approved display, respects Hide and persists Stop')

  fs.writeFileSync(path.join(data,'Rooms','My room-.glb'),'glTF damaged')
  await p.reload();await p.waitForSelector('[data-ready]')
  assert.match(await p.innerText('#hint'),/bedroom is shown/)
  assert.equal(await p.locator('.monitor strong').first().textContent(),'Laptop')
  await switchRoom(p,'')
  assert.equal(saved().room,'')
  assert(await p.isHidden('#hint'))
  console.log('PASS a damaged room falls back to the bedroom')
  assert.deepEqual(studio.errors,[]);assert.deepEqual(studio.outside,[])
}finally{
  await studio.close()
  fs.rmSync(dir,{recursive:true,force:true})
}
