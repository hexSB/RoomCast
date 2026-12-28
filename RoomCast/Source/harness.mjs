import fs from 'node:fs'
import {chromium} from 'playwright'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import path from 'node:path'
export async function start({fixture=false,deskTest=false,videoTest=false,width=1260,height=848}={}){
  const root=path.resolve('..')
  const server=deskTest||videoTest?spawn(process.execPath,[(deskTest?'desk':'video')+'-tests/server.cjs',root,'--serve'],{stdio:['pipe','pipe','inherit']}):
    spawn(path.join(root,'RoomCast.app/Contents/MacOS/RoomCast'),['--serve'],{stdio:['ignore','pipe','inherit']})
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
  const close=async()=>{await b.close();server.kill('SIGTERM')}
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
