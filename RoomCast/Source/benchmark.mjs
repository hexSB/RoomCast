// Local two-page benchmark. No physical devices, external sites or production hooks.
import {spawn,execFileSync} from 'node:child_process'
import {once} from 'node:events'
import {statSync,readFileSync,mkdtempSync} from 'node:fs'
import {tmpdir} from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import {chromium} from 'playwright'

const displays=process.argv.includes('--displays')
const app=path.resolve(process.argv.slice(2).find(arg=>arg!=='--displays')||'../RoomCast.app','Contents')
const server=displays?spawn(process.execPath,['monitor-tests/server.cjs','--equibop'],{
  stdio:['pipe','pipe','inherit'],env:{...process.env,TEST_RC_RESOURCES:path.join(app,'Resources'),
    TEST_RC_FIXTURES:path.resolve('../Equibop/Checks/Displays'),TEST_RC_OWNER:'1',TEST_RC_PID:'1',
    ROOMCAST_EQUIBOP_WINDOW:'1',ROOMCAST_EQUIBOP_PID:'1',TEST_RC_FULL_RATE:'1'}
}):spawn(path.join(app,'MacOS/RoomCast'),['--equibop'],{stdio:['pipe','pipe','inherit'],env:{...process.env,ROOMCAST_DATA:mkdtempSync(path.join(tmpdir(),'roomcast-data-'))}})
let browser
try{
  const [line]=await once(server.stdout,'data')
  const {port,ticket}=JSON.parse(line)
  const origin='http://127.0.0.1:'+port
  browser=await chromium.launch({channel:'chrome',args:['--use-angle=metal',
    '--disable-backgrounding-occluded-windows','--disable-renderer-backgrounding','--disable-background-timer-throttling']})
  const cdp=await browser.newBrowserCDPSession()
  const processes=async()=>(await cdp.send('SystemInfo.getProcessInfo')).processInfo
  const context=await browser.newContext({viewport:{width:1220,height:850}})
  // Intercepting requests instead would copy every tracked picture through this script.
  await context.setExtraHTTPHeaders({'X-RoomCast-Session':ticket})
  const [control,clean]=await Promise.all([context.newPage(),context.newPage()])
  await clean.setViewportSize({width:1920,height:1080})
  await control.addInitScript({content:readFileSync('tracker-tests/fixture.js','utf8')+'\nwindow.settings=settings'})
  await context.addInitScript(()=>{
    const stats=window.stats={draws:0,triangles:0,frames:0,decoded:0,poses:0,both:0}
    const decode=window.createImageBitmap
    window.createImageBitmap=async(...args)=>{
      const image=await decode(...args)
      if(args[0]?.type==='image/jpeg')stats.decoded++
      return image
    }
    const gl=WebGL2RenderingContext.prototype
    for(const key of ['drawElements','drawArrays']){
      const draw=gl[key]
      gl[key]=function(...args){
        stats.draws++
        if(args[0]===this.TRIANGLES)stats.triangles+=(key==='drawElements'?args[1]:args[2])/3
        return draw.apply(this,args)
      }
    }
    const post=BroadcastChannel.prototype.postMessage
    BroadcastChannel.prototype.postMessage=function(data){
      if(this.name==='roomcast-scene-v1'&&Number.isSafeInteger(data)&&data>0)stats.frames++
      return post.call(this,data)
    }
    const json=Response.prototype.json
    Response.prototype.json=async function(){
      const data=await json.call(this)
      if(data?.type==='track-result'&&data.face.faceLandmarks.length){
        stats.poses++
        if(data.hands?.landmarks.length===2)stats.both++
      }
      return data
    }
    const send=Worker.prototype.postMessage
    const watched=new WeakSet()
    Worker.prototype.postMessage=function(...args){
      if(!watched.has(this)){
        watched.add(this)
        this.addEventListener('message',({data})=>{
          if(data.pose){
            stats.poses++
            if(data.pose.leftHand&&data.pose.rightHand)stats.both++
          }
        })
      }
      return send.apply(this,args)
    }
  })
  const errors=[]
  for(const page of [clean,control])page.on('pageerror',e=>errors.push(e.message))
  await control.bringToFront()
  const start=performance.now()
  await Promise.all([control.goto(origin+'/control'),clean.goto(origin+'/clean')])
  await control.waitForFunction(()=>document.body.dataset.ready==='true')
  const readyMs=Math.round(performance.now()-start)
  const gpu=await clean.evaluate(()=>{
    const gl=document.querySelector('canvas').getContext('webgl2')
    return gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL)
  })
  const result={chrome:browser.version(),gpu,readyMs,modelBytes:statSync(path.join(app,'Resources/Studio/sakurada.glb')).size}
  // CPU seconds and memory of the server and its native helpers.
  const helpers=()=>{
    const all=execFileSync('ps',['-Ao','pid=,ppid=,rss=,time='],{encoding:'utf8'}).trim().split('\n').map(l=>l.trim().split(/\s+/))
    const mine=all.filter(p=>p[0]==server.pid||p[1]==server.pid)
    return {cpu:mine.reduce((sum,p)=>sum+p[3].split(':').reduce((t,n)=>t*60+Number(n),0),0),rss:mine.reduce((sum,p)=>sum+Number(p[2]),0)}
  }
  const sample=async()=>{
    const procs=await processes(),native=helpers()
    const [preview,output]=await Promise.all([control,clean].map(p=>p.evaluate(()=>({...stats}))))
    return {at:performance.now(),procs,native,preview,output}
  }
  const round=v=>Math.round(v*10)/10
  async function measure(name){
    await control.waitForTimeout(1000)
    const a=await sample()
    await control.waitForTimeout(4000)
    const b=await sample()
    const seconds=(b.at-a.at)/1000
    const frames=b.output.frames-a.output.frames
    const cpu=b.procs.reduce((sum,p)=>{
      const old=a.procs.find(prev=>prev.id===p.id)
      return sum+(old?p.cpuTime-old.cpuTime:0)
    },b.native.cpu-a.native.cpu)
    const rss=execFileSync('ps',['-o','rss=','-p',b.procs.map(p=>p.id).join(',')],{encoding:'utf8'})
    const delta=(where,key)=>b[where][key]-a[where][key]
    result[name]={
      fps:round(frames/seconds),cpuPercent:round(100*cpu/seconds),cpuMsPerPair:round(cpu*1000/frames),
      rssMiB:round(rss.trim().split(/\s+/).reduce((sum,k)=>sum+Number(k),b.native.rss)/1024),
      helperCpu:round(100*(b.native.cpu-a.native.cpu)/seconds),
      draws:round(delta('output','draws')/frames),previewDraws:delta('preview','draws'),
      triangles:Math.round(delta('output','triangles')/frames),
      poseHz:round(delta('preview','poses')/seconds),bothHz:round(delta('preview','both')/seconds)
    }
    if(displays){
      result[name].jpegHz=round(delta('output','decoded')/seconds)
      assert(result[name].jpegHz>0)
    }
    assert(frames>0&&delta('output','draws')>0)
    if(name!=='demo')assert(result[name].bothHz>0)
  }
  if(displays){
    await control.locator('#desk').click()
    for(const i of [0,1]){
      const card=control.locator('[data-screen="'+i+'"]')
      await card.locator('.source').click()
      await control.locator('.displayOption').click()
      await control.locator('[data-screen="'+i+'"][data-mode=preview] .source').click()
      await control.waitForSelector('[data-screen="'+i+'"][data-mode=live]')
    }
    await control.locator('#deskDismiss').click()
    await control.evaluate(()=>document.querySelector('#darkRoom').click())
  }
  await measure('demo')
  await control.evaluate(()=>{
    Object.assign(settings,{visible:true,left:true,right:true,speak:true})
    document.getElementById('camera').click()
  })
  await control.waitForFunction(()=>stats.both>3,null,{timeout:8000})
  await measure('tracking')
  if(displays){
    await control.evaluate(()=>document.querySelector('[data-view=face]').click())
    await control.waitForSelector('[data-view=face][aria-pressed=true]')
    await measure('face')
  }
  await control.evaluate(()=>document.querySelector('[data-view=head]').click())
  await control.waitForSelector('[data-view=head][aria-pressed=true]')
  await measure('head')
  // Same signal Electron sends on minimize. Older builds keep both draws.
  const supported=await control.evaluate(()=>{
    window.roomCastPreview?.(false)
    return !!window.roomCastPreview
  })
  await measure('minimizedHead')
  await control.evaluate(()=>document.querySelector('[data-view=front]').click())
  await control.waitForSelector('[data-view=front][aria-pressed=true]')
  await measure('minimizedFront')
  if(supported){
    assert.equal(result.minimizedHead.previewDraws,0)
    assert.equal(result.minimizedFront.previewDraws,0)
    await control.evaluate(()=>window.roomCastPreview(true))
    const previous=await control.evaluate(()=>stats.draws)
    await control.waitForFunction(n=>stats.draws>n,previous,{timeout:2000})
  }
  assert.deepEqual(errors,[])
  console.log(JSON.stringify(result,null,2))
  await context.close()
}finally{
  server.stdin.end()
  await browser?.close()
}
