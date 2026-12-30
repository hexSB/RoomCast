// Close Chrome completely and reopen the same profile. Synthetic displays
// only, including a WebView2 message/buffer fixture for the Windows UI.
import {chromium} from 'playwright'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

function webview(){
  const host=window.chrome.webview=new EventTarget()
  const message=data=>host.dispatchEvent(new MessageEvent('message',{data}))
  host.releaseBuffer=()=>{}
  host.postMessage=({type,request,key})=>setTimeout(()=>{
    if(type==='display-list')message({type,items:['A','B'].map((key,i)=>({key,name:'Display '+(i+1),width:1280,height:720}))})
    if(type==='display-start'){
      const pixels=new Uint32Array(320*180).fill(key==='A'?0xff9933dd:0xffdd9933)
      host.dispatchEvent(Object.assign(new Event('sharedbufferreceived'),{
        additionalData:{name:'display',request,width:320,height:180},getBuffer:()=>pixels.buffer}))
    }
    if(type==='display-start'||type==='display-next')message({type:'display-frame',request})
  },10)
}
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'rc-resume-'))
const launch=()=>spawn(process.execPath,['monitor-tests/standalone.cjs'],{env:{...process.env,ROOMCAST_DATA:dir},stdio:['ignore','pipe','inherit']})
let browser,server,url,origin
async function restart(){
  server?.kill()
  server=launch()
  url=String((await once(server.stdout,'data'))[0]).trim()
  origin=new URL(url).origin
  // The WebView fixture has no EventSource of its own. Keep the loopback
  // server available even when shutting down Chrome takes several seconds.
  await fetch(origin+'/presence')
}
try{
  await restart()
  const denied=await fetch(origin+'/monitors/list',{method:'POST',headers:{Origin:origin,'Sec-Fetch-Site':'same-origin'}})
  assert.equal(denied.status,403)
  for(const platform of ['mac','windows']){
    let p
    const errors=[]
    async function reopen(){
      if(browser){
        await Promise.all(browser.pages().map(page=>page.close()))
        await browser.close()
      }
      if(platform==='mac'&&p)await restart()
      browser=await chromium.launchPersistentContext(path.join(dir,platform),{channel:'chrome',headless:true,
        args:['--use-angle=metal','--enable-unsafe-swiftshader'],viewport:{width:1340,height:890}})
      p=browser.pages()[0]
      if(platform==='windows')await p.addInitScript(webview)
      p.on('pageerror',e=>errors.push(e.message))
      await p.goto(platform==='windows'?origin:url)
      await p.waitForSelector('[data-ready]')
      await p.click('#desk')
    }
    const card=i=>p.locator('[data-screen="'+i+'"]')
    const mode=(i,m)=>p.waitForSelector('[data-screen="'+i+'"][data-mode="'+m+'"]',{timeout:15000})
    const click=i=>card(i).locator('.source').click()
    const shot=async label=>{
      await p.mouse.move(2,2);await p.waitForTimeout(400)
      await p.screenshot({path:'readouts/restore-'+platform+'-'+label+'.png'})
    }
    await reopen()
    for(const i of [0,1]){
      await click(i)
      await p.locator('.displayOption').nth(1-i).waitFor()
      if(!i)await shot('chooser')
      await p.locator('.displayOption').nth(1-i).click()
      await mode(i,'preview')
      if(!i){await click(i);await mode(i,'live')}
    }
    const ids=()=>p.evaluate(()=>[0,1].map(i=>JSON.parse(localStorage.getItem('rc.screen.'+i)).key))
    const keys=await ids()
    assert.notEqual(keys[0],keys[1])
    await shot('before')
    await reopen()
    await mode(0,'live');await mode(1,'preview')
    assert.deepEqual(await ids(),keys)
    assert.equal(await p.innerText('#liveCount'),'1 live')
    assert.equal(await p.locator('.glass canvas').count(),2)
    assert.equal(await p.locator('.displayOption').count(),0)
    await shot('after')
    console.log('PASS',platform,'live and private monitors restored after full browser exit')
    await click(0);await mode(0,'preview')
    if(platform==='mac'){
      await p.route('**/monitors/list',async route=>{
        const response=await route.fetch({headers:{...route.request().headers(),origin,'sec-fetch-site':'same-origin'}})
        assert.equal(response.status(),200)
        const items=await response.json()
        items[0].key=items[0].key.replace('202','303')
        await route.fulfill({response,json:items})
      })
    }else await p.evaluate(()=>localStorage.setItem('rc.screen.1',JSON.stringify({type:'monitor',key:'missing',shown:true})))
    await p.reload();await p.waitForSelector('[data-ready]');await p.click('#desk')
    await mode(0,'preview');await mode(1,'idle')
    assert.equal(await card(1).locator('small').innerText(),'Screen unavailable')
    assert(await p.isHidden('#liveCount'))
    await card(1).locator('.remove').click()
    await p.keyboard.press('Shift+Escape')
    await p.reload();await p.waitForSelector('[data-ready]');await p.click('#desk')
    assert.equal(await p.locator('.glass canvas').count(),0)
    assert.equal(await card(0).locator('small').innerText(),'Screen paused')
    assert.equal(await card(1).locator('small').innerText(),'Artwork')
    assert.equal(await card(0).locator('.source').innerText(),'Resume')
    await click(0);await mode(0,'preview')
    assert.deepEqual(errors,[])
    console.log('PASS',platform,'Hide, missing display, forget and explicit stop across reload')
  }
}finally{
  await Promise.all(browser?.pages().map(page=>page.close())??[])
  server.kill()
  await browser?.close()
  fs.rmSync(dir,{recursive:true,force:true})
}
