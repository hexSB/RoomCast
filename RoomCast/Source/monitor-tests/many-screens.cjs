// Electron only. The real plugin session with a six-screen room, every screen
// shown at once and Follow on. Run: electron monitor-tests/many-screens.cjs room.glb
const {app,BrowserWindow}=require('electron')
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path')
const source=path.resolve(__dirname,'..'),work=fs.mkdtempSync(path.join(os.tmpdir(),'roomcast-many-'))
app.setPath('userData',path.join(work,'browser'));app.setPath('home',work)
app.commandLine.appendSwitch('use-angle','metal')
app.dock?.hide()
const plugin=path.join(work,'plugin.cjs')
require('esbuild').buildSync({entryPoints:[path.join(source,'../../src/userplugins/macScreenAudio.equibop/roomCast.ts')],
  bundle:true,platform:'node',external:['electron'],outfile:plugin})
const data=path.join(work,'data')
fs.mkdirSync(path.join(data,'Rooms'),{recursive:true})
fs.copyFileSync(process.argv.at(-1),path.join(data,'Rooms','Many.glb'))
fs.writeFileSync(path.join(data,'settings.json'),'{"room":"Many"}')
const launcher=path.join(work,'Documents/local_exports/RoomCast/RoomCast.app/Contents/MacOS/RoomCast')
fs.mkdirSync(path.dirname(launcher),{recursive:true})
fs.writeFileSync(launcher,'#!/bin/zsh\nexec "$TEST_RC_NODE" "'+source+'/monitor-tests/server.cjs" "$@"\n',{mode:0o700})
const timeout=setTimeout(()=>{console.error('FAIL timeout');app.exit(1)},90000)
app.whenReady().then(async()=>{
  let control,clean,room
  app.on('browser-window-created',(_,w)=>{
    w.showInactive=()=>{}
    w.webContents.on('did-finish-load',()=>{
      if(w.webContents.getURL().endsWith('/control'))control=w
      if(w.webContents.getURL().endsWith('/clean'))clean=w
    })
  })
  const owner=new BrowserWindow({show:false})
  await owner.loadURL('about:blank')
  Object.assign(process.env,{TEST_RC_DATA:data,TEST_RC_OWNER:owner.getMediaSourceId().split(':')[1],TEST_RC_PID:String(process.pid),
    TEST_RC_RESOURCES:path.join(source,'../RoomCast.app/Contents/Resources'),TEST_RC_FIXTURES:path.join(source,'../Equibop/Checks/Displays')})
  try{
    room=require(plugin).prepareRoomCast(owner.webContents.mainFrame,()=>{})
    assert.equal(await room.ready,true)
    const js=(w,code)=>w.webContents.executeJavaScript(code,true)
    // Count each decoded picture in the page that draws the share.
    await js(clean,`(()=>{const d=createImageBitmap;window.sizes=0;window.createImageBitmap=async(...a)=>{sizes++;return d(...a)}
      const f=fetch;window.live=new Set();window.fetch=async(u,o)=>{const r=await f(u,o);if(r.ok&&String(u).startsWith('/monitors/live/'))live.add(u);return r}})()`)
    const count=await js(control,`(async()=>{
      const until=async f=>{for(let i=0;i<200;i++){if(f())return;await new Promise(r=>setTimeout(r,100))}throw Error('stalled: '+f)}
      document.getElementById('follow').click()
      const cards=[...document.querySelectorAll('.monitor')]
      for(const c of cards){
        c.querySelector('.source').click()
        await until(()=>document.querySelector('.displayOption'))
        document.querySelector('.displayOption').click()
        await until(()=>c.dataset.mode==='preview')
        c.querySelector('.source').click()
        await until(()=>c.dataset.mode==='live')
      }
      return cards.length
    })()`)
    assert(count>2)
    for(let i=0;i<50&&await js(clean,'live.size')<count;i++)await new Promise(r=>setTimeout(r,100))
    assert.equal(await js(clean,'live.size'),count)
    console.log('PASS '+count+' screens live at once in the shared picture')
    // Both pages have more streams open than Chromium's default per-host limit.
    // The room service must remain reachable while all captures stay open.
    await js(clean,'window.original=document.getElementById("render");true')
    for(const [name,n] of [['',1],['Many',count]]){
      const changed=await js(control,`(async()=>{
        const menu=document.getElementById('room')
        menu.value=${JSON.stringify(name)}
        menu.dispatchEvent(new Event('change'))
        for(let i=0;i<150;i++){
          if(!menu.disabled&&document.querySelectorAll('.monitor[data-mode="live"]').length===${n})
            return document.getElementById('follow').checked&&document.getElementById('liveCount').textContent==='${n} live'
          await new Promise(r=>setTimeout(r,100))
        }
        return false
      })()`)
      assert(changed,'switch to '+(name||'bedroom'))
      assert(await js(clean,'original===document.getElementById("render")'))
    }
    assert.equal(await js(clean,'live.size'),count)
    await js(control,"document.getElementById('stopScreens').click()")
    assert.equal(await js(control,"document.querySelectorAll('.monitor[data-mode=live]').length"),0)
    console.log('PASS six captures survive Bedroom and return with the original authorized IDs')
  }catch(e){console.error('FAIL',e);process.exitCode=1}
  clearTimeout(timeout);room?.close()
  setTimeout(()=>{fs.rmSync(work,{recursive:true,force:true});app.exit(process.exitCode??0)},500)
})
