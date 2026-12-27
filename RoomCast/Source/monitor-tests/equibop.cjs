// Test only. Both displays are generated content. Sample the renderer through
// the isolated WebRTC receiver, not the private controller's canvas.
const assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path')
module.exports=async function({clean,control,js,go,png,wait}){
  const ui=q=>js(control,q),out=q=>js(clean,q)
  const click=selector=>ui('document.querySelector('+JSON.stringify(selector)+').click()')
  const shot=async name=>fs.writeFileSync(path.join(__dirname,name+'.png'),(await control.webContents.capturePage()).toPNG())
  const until=async (fn,where)=>{
    for(let n=0;n<80;n++){if(await fn())return;await wait(75)}
    console.log(await ui("document.querySelector('#deskPanel').innerText"))
    throw Error('Not ready '+where)
  }
  const state=async(i,mode)=>until(()=>ui("document.querySelectorAll('.monitor')["+i+"].dataset.mode==='"+mode+"'"),i+' '+mode)
  const names=['Retina · Test','External · Test']
  let firstList=true
  const select=async (i,deny=false)=>{
    await click('[data-screen="'+i+'"] .source')
    await until(()=>ui("!!document.querySelector('.displayOption')"),'display names')
    const options=await ui("Array.from(document.querySelectorAll('.displayOption'),b=>b.innerText)")
    assert.equal(options.length,1)
    assert(options[0].includes(names[i])&&!options[0].includes(names[1-i]),'Wrong choice for slot '+i+': '+options)
    if(firstList){
      firstList=false
      // The list has been read. Both IDs exist, but neither may cross slots.
      assert.equal(await status(control,'preview/0/202'),403)
      assert.equal(await status(control,'preview/1/101'),403)
      await shot('DisplayPicker')
    }
    await click('.displayOption')
    await state(i,deny?'idle':'preview')
  }
  const tap=async i=>click('[data-screen="'+i+'"] .source')
  const status=async (w,route)=>js(w,`fetch('/monitors/'+${JSON.stringify(route)},{method:'POST',headers:{'X-RoomCast-Monitor':document.querySelector('meta[name=roomcast-monitor]').content}}).then(r=>r.status)`)
  const diff=async(mode=0,save=false)=>{
    await wait(450)
    return go(`(()=>{
      const v=document.querySelector('video'),c=document.createElement('canvas')
      c.width=1080;c.height=608
      const cx=c.getContext('2d',{willReadFrequently:true})
      cx.drawImage(v,0,0,1080,608)
      // In both views, sample inside the laptop, center and right bezels in that order.
      const rects=${mode}===0?[[269,267,19,53],[316,219,80,67],[442,185,96,58]]:
        [[39,180,137,123],[390,210,265,106],[908,212,144,118]]
      const values=rects.map(a=>cx.getImageData(...a).data)
      if(${save})window.ref=values
      return values.map((arr,j)=>{
        let sum=0,teal=0,purple=0
        for(let i=0;i<arr.length;i+=4){
          for(let k=i;k<i+3;k++)sum+=Math.abs(arr[k]-ref[j][k])
          teal+=arr[i+1]-arr[i]
          purple+=arr[i+2]-arr[i+1]
        }
        const pixels=arr.length/4
        return {delta:Math.round(100*sum/arr.length)/100,teal:Math.round(teal/pixels),purple:Math.round(purple/pixels)}
      })
    })()`)
  }
  // A change alone could be a black frame or a swapped source. Check for the
  // green lake on the laptop and the purple sunset on the center monitor.
  const received=async(mode,laptop,center,where)=>{
    const [left,middle,right]=await diff(mode)
    console.log(where,{laptop:left,center:middle,right})
    assert.deepEqual(await out('latest.slice(68,70)'),[laptop,center],where+' feed IDs')
    const quiet=mode?9:4
    assert(laptop?left.delta>13&&left.teal>20:left.delta<quiet,where+' laptop')
    assert(center?middle.delta>13&&middle.purple>30:middle.delta<quiet,where+' center')
    assert(right.delta<quiet,where+' right wallpaper')
  }
  assert(await ui("!document.getElementById('deskPanel').hidden"))
  assert.deepEqual(await ui("Array.from(document.querySelectorAll('.monitorTop strong'),s=>s.textContent.trim())"),['Laptop','Center'])
  assert.equal(await out("fetch('/control').then(r=>r.status)"),403)
  assert.equal(await ui("fetch('/clean').then(r=>r.status)"),403)
  assert.equal(await status(clean,'list'),403)
  assert.equal(await status(clean,'preview/0/101'),403)
  assert.equal(await status(clean,'show/1'),403)
  assert.equal(await status(control,'live/1'),403)
  assert.equal(await ui("fetch('/monitors/list',{method:'POST'}).then(r=>r.status)"),403)
  assert.equal(await ui("document.querySelectorAll('.glass canvas').length"),0)
  await click('#follow')
  await until(()=>ui("document.getElementById('desk').classList.contains('following')"),'pointer fixture')
  await diff(0,true)
  await select(0);await select(1)
  await received(0,0,0,'Private previews')
  assert.equal(await status(clean,'live/1'),403)
  assert.equal(await status(clean,'live/2'),403)
  await shot('PrivateDisplays')
  await png('Artwork')
  await tap(0);await state(0,'live')
  await received(0,1,0,'Desk laptop only')
  await tap(1);await state(1,'live')
  await received(0,1,2,'Desk laptop and center')
  assert.equal(await out("document.querySelectorAll('video,button,header,aside').length"),0)
  await shot('MonitorControls')
  await png('DeskMonitors')
  for(const width of [1020,865,675,550,1220]){
    control.setSize(width,width===1220?850:555)
    await wait(90)
    const fits=await ui(`['header','footer','nav','#deskPanel'].every(q=>{
      const o=document.querySelector(q);return o.scrollWidth<=o.clientWidth+1
    })`)
    assert(fits,'Control overflow at '+width)
  }
  await tap(0);await state(0,'preview')
  await received(0,0,2,'Desk hidden laptop')
  assert.equal(await status(clean,'live/1'),403)
  await tap(0);await state(0,'live')
  await click('[data-view=head]')
  await until(()=>out("latest[1]===7&&latest[68]===1&&latest[69]===2"),'live feeds retained in Head POV')
  for(const i of [0,1]){
    await state(i,'live')
    await tap(i);await state(i,'preview')
  }
  await until(()=>out("latest[68]===0&&latest[69]===0"),'both feeds hidden')
  await diff(1,true)
  await png('HeadArtwork')
  await tap(0);await state(0,'live')
  assert.equal(await out('latest[1]'),7)
  await received(1,1,0,'Head POV laptop only')
  assert.equal(await status(clean,'live/2'),403)
  await tap(1);await state(1,'live')
  await received(1,1,2,'Head POV laptop and center')
  assert.equal(await out("malformed"),false)
  assert.equal(await go("track.readyState"),'live')
  assert(!control.webContents.isBeingCaptured()&&clean.webContents.isBeingCaptured())
  await shot('HeadMonitorControls')
  await png('HeadMonitors')
  // The local capture alone can stay full size even when WebRTC reduces
  // the transmitted resolution. Measure decoded frames in a second peer.
  const measure=require('./quality.cjs')
  const receiver=async name=>{
    const stats=await measure({go,dir:__dirname,name,bitrate:Math.round(1920*1080*60*.08),fps:60})
    console.log(name,JSON.stringify(stats))
    assert.equal(stats.contentHint,'detail')
    assert.deepEqual([stats.receive.width,stats.receive.height],[1920,1080])
    assert(stats.receive.fps>0)
  }
  await receiver('ReceiverStill')
  await ui('window.moving=setInterval(()=>{trial.turn=.88*Math.sin(performance.now()/720);trial.lookUp=.22*Math.cos(performance.now()/920)},20)')
  try{await receiver('ReceiverMotion')}
  finally{await ui('clearInterval(window.moving);trial.turn=0;trial.lookUp=0')}
  await wait(1400)
  console.log('PASS 1080p remote decode at rest and during simulated head turns')
  const frames=await out('seen')
  await ui(`const mark=document.createElement('div');mark.id='privateMarker';Object.assign(mark.style,{position:'fixed',inset:'0',zIndex:999,background:'#ff00ff'});document.body.append(mark)`)
  await wait(420)
  await received(1,1,2,'Head POV private overlay')
  await png('GuardedMonitors')
  const leak=await go(`(()=>{const v=document.querySelector('video'),c=document.createElement('canvas')
    c.width=240;c.height=135;const ctx=c.getContext('2d');ctx.drawImage(v,0,0,240,135)
    const p=ctx.getImageData(0,0,240,135).data;let count=0
    for(let i=0;i<p.length;i+=4)if(p[i]>230&&p[i+1]<18&&p[i+2]>230)count++
    return count})()`)
  const draws=(await out('seen'))-frames
  console.log('Live screens, magenta overlay pixels, draws',leak,draws)
  assert(draws>0,'Clean view froze while controls were covered')
  assert.equal(leak,0)
  await ui("document.getElementById('privateMarker').remove()")
  await click('[data-view="keys"]')
  await until(()=>out('latest[1]===3&&latest[68]===1&&latest[69]===2'),'fixed POV feeds')
  await wait(550)
  await png('POVMonitors')
  await click('[data-view="head"]')
  await until(()=>out('latest[1]===7&&latest[68]===1&&latest[69]===2'),'Head POV feeds restored')
  await wait(480)
  await click('[data-screen="0"] .remove')
  await state(0,'idle')
  await received(1,0,2,'Head POV disconnected laptop')
  await ui("window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',shiftKey:true}))")
  await state(1,'idle')
  await received(1,0,0,'Stop restored artwork')
  assert.equal(await ui("document.querySelectorAll('.glass canvas').length"),0)
  assert.equal(await status(clean,'live/2'),409)
  assert.equal(await go("track.readyState"),'live')
  await click('#desk')
  fs.writeFileSync(process.env.TEST_RC_STATE,'denied')
  await select(0,true)
  assert.match(await ui("document.getElementById('deskHelp').textContent"),/Allow Screen/)
  assert.deepEqual(await out('latest.slice(68,70)'),[0,0])
  fs.writeFileSync(process.env.TEST_RC_STATE,'lost')
  await select(0)
  await tap(0)
  await state(0,'live')
  await until(()=>out('latest[68]>0'),'show before disconnect')
  await state(0,'idle')
  await until(()=>out('latest[68]===0'),'lost display cleared')
  assert.match(await ui("document.getElementById('deskHelp').textContent"),/stopped or changed/)
  await received(1,0,0,'Lost laptop restored artwork')
  fs.writeFileSync(process.env.TEST_RC_STATE,'normal')
  await select(1)
  await tap(1)
  await state(1,'live')
  await click('#stopScreens')
  await state(1,'idle')
  await click('#follow')
  assert.equal(await go("track.readyState"),'live')
  console.log('PASS simulated denial, loss, reconnect, stop, compact UI and pointer')
  await click('[data-view=across]')
  await wait(500)
  console.log('PASS display permissions, private previews, individual visibility, two monitors, head POV, stop and camera isolation')
}
