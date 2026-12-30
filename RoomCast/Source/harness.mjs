import fs from 'node:fs'
import {chromium} from 'playwright'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import path from 'node:path'
import os from 'node:os'
export async function start({fixture=false,deskTest=false,videoTest=false,data=null,width=1260,height=848}={}){
  const root=path.resolve('..')
  // Tests never see or change the rooms and choices saved by the real app.
  const folder=data??fs.mkdtempSync(path.join(os.tmpdir(),'roomcast-data-'))
  const env={...process.env,ROOMCAST_DATA:folder}
  const server=deskTest||videoTest?spawn(process.execPath,[(deskTest?'desk':'video')+'-tests/server.cjs',root,'--serve'],{env,stdio:['pipe','pipe','inherit']}):
    spawn(path.join(root,'RoomCast.app/Contents/MacOS/RoomCast'),['--serve'],{env,stdio:['ignore','pipe','inherit']})
  const [d]=await once(server.stdout,'data')
  const url=d.toString().trim()
  const b=await chromium.launch({headless:true,channel:'chrome',args:[...(deskTest?['--auto-select-tab-capture-source-by-title=RoomCast generated source']:[]),'--disable-backgrounding-occluded-windows','--disable-renderer-backgrounding','--disable-background-timer-throttling','--use-angle=metal','--enable-unsafe-swiftshader']})
  const c=await b.newContext({viewport:{width,height},deviceScaleFactor:1})
  const outside=[],errors=[]
  c.on('request',r=>{if(/^https?:/.test(r.url())&&!r.url().startsWith(url))outside.push(r.url())})
  c.on('page',p=>{
    p.on('pageerror',e=>{console.log('ERROR',e);errors.push(e.message)})
    p.on('console',msg=>{if(msg.type()==='error'||msg.type()==='warning')console.log('BROWSER',msg.text().slice(0,500))})
  })
  const page=await c.newPage()
  if(fixture)await page.addInitScript({content:fs.readFileSync('tracker-tests/fixture.js','utf8')+`
Object.assign(window,{requests,cameras,settings});Object.defineProperty(window,'mode',{set:x=>mode=x,get:()=>mode})`})
  const close=async()=>{
    await b.close()
    server.kill('SIGTERM')
    if(!data)fs.rmSync(folder,{recursive:true,force:true})
  }
  try{
    await page.goto(url)
    await page.waitForSelector('[data-ready]',{timeout:15000})
    console.log('READY',await page.evaluate(()=>{const gl=document.querySelector('canvas').getContext('webgl2');return gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL)}))
  }catch(err){await close();throw err}
  return {b,page,c,root,close,url,outside,errors,server}
}
export async function view(p,k){
  await p.locator('[data-view="'+k+'"]').click()
  await p.waitForSelector('[data-view="'+k+'"][aria-pressed="true"]',{timeout:15000})
  await p.waitForTimeout(380)
}

// Import through the studio. Returns the refusal shown to the user, or nothing.
export async function importRoom(p,file,pick=()=>p.setInputFiles('#roomFile',file)){
  await p.evaluate(()=>{window.beforeImport=document.getElementById('render');document.getElementById('hint').hidden=true})
  await pick()
  await p.waitForFunction(()=>!document.getElementById('importRoom').disabled,undefined,{timeout:60000})
  if(!await p.evaluate(()=>window.beforeImport===document.getElementById('render')))throw Error('Room import replaced the studio')
  if(await p.isVisible('#hint'))return p.innerText('#hint')
}
// Put a numbered card on each monitor, magenta on 1, green on 2, then other colours.
export async function showCards(p){
  await p.evaluate(()=>{
    let n=0
    navigator.mediaDevices.getDisplayMedia=async()=>{
      const el=document.createElement('canvas'),ctx=el.getContext('2d'),i=n++
      el.width=1280;el.height=720
      const paint=()=>{
        ctx.fillStyle=['#ff00ff','#00ff00'][i]??'hsl('+i*47%360+' 90% 60%)';ctx.fillRect(0,0,1280,720)
        ctx.fillStyle='#000';ctx.font='bold 420px sans-serif';ctx.fillText(i+1,120,500)
      }
      paint();setInterval(paint,100)
      return el.captureStream(10)
    }
  })
  await p.click('#desk')
  for(let i=0;i<await p.locator('.monitor').count();i++){
    const card='[data-screen="'+i+'"]'
    await p.click(card+' .source')
    await p.waitForSelector(card+'[data-mode=preview]')
    await p.click(card+' .source')
    await p.waitForSelector(card+'[data-mode=live]')
  }
  await p.click('#deskDismiss')
}
