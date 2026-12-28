// Measures CPU, memory and GPU of every RoomCast process on Windows. Setup is the same as test.mjs.
// node benchmark.mjs <app folder> <clip folder from webcam.mjs> [seconds] [gpu]. Windows stay hidden. gpu tracks on the graphics card.
// Also measures versions before WebView2, which have node.exe. Run it on the desktop: ssh draws without the GPU.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import {spawn,execFileSync} from 'node:child_process'
import {once} from 'node:events'
import {chromium} from 'playwright-core'
import {launch} from './launch.mjs'
const [app,clips,time='15',gpu]=process.argv.slice(2),seconds=Number(time)
const round=v=>Math.round(v*10)/10
const flags=['--disable-backgrounding-occluded-windows','--disable-renderer-backgrounding','--disable-background-timer-throttling']
const script=`$ErrorActionPreference='SilentlyContinue'
$p=@(Get-CimInstance Win32_Process|select ProcessId,ParentProcessId,@{n='Born';e={$_.CreationDate.Ticks}},Name,CommandLine,KernelModeTime,UserModeTime,PrivatePageCount,WorkingSetSize)
$w=@{};Get-CimInstance Win32_PerfRawData_PerfProc_Process|%{$w[[string]$_.IDProcess]=$_.WorkingSetPrivate}
$g=@(Get-CimInstance Win32_PerfRawData_GPUPerformanceCounters_GPUEngine|select Name,RunningTime)
@{t=[DateTime]::UtcNow.Ticks;p=$p;w=$w;g=$g}|ConvertTo-Json -Depth 4 -Compress`
const snapshot=()=>JSON.parse(execFileSync('powershell',['-NoProfile','-Command',script],{encoding:'utf8',maxBuffer:1<<28}))
function tree(all,roots){
  const ids=new Set(roots)
  // Windows reuses process IDs, so a parent must also be older than its child.
  const born=new Map(all.map(p=>[p.ProcessId,p.Born]))
  for(let n=-1;n!==ids.size;){n=ids.size;for(const p of all)if(ids.has(p.ParentProcessId)&&born.get(p.ParentProcessId)<=p.Born)ids.add(p.ProcessId)}
  return ids
}
const kind=p=>(p.CommandLine?.match(/--utility-sub-type=\S*?(\w+)(\s|$)/)?.[1]??p.CommandLine?.match(/--type=(\S+)/)?.[1]??p.Name.replace('.exe','').replace('msedgewebview2','msedge'))
function compare(a,b,roots){
  const ids=tree(b.p,roots),wall=b.t-a.t,cpu={},mem={},gpu={}
  let cpuTotal=0,memTotal=0
  for(const p of b.p)if(ids.has(p.ProcessId)){
    const old=a.p.find(o=>o.ProcessId===p.ProcessId),k=kind(p)
    if(p.Name==='conhost.exe')continue
    const used=old?(p.KernelModeTime+p.UserModeTime-old.KernelModeTime-old.UserModeTime)/wall*100:0
    cpu[k]=(cpu[k]??0)+used;cpuTotal+=used
    const m=(b.w[p.ProcessId]??0)/2**20
    mem[k]=(mem[k]??0)+m;memTotal+=m
  }
  for(const e of b.g){
    if(!ids.has(Number(e.Name.match(/^pid_(\d+)/)?.[1])))continue
    const old=a.g.find(o=>o.Name===e.Name),k=e.Name.split('engtype_')[1]
    gpu[k]=(gpu[k]??0)+(old?(e.RunningTime-old.RunningTime)/wall*100:0)
  }
  const tidy=o=>Object.fromEntries(Object.entries(o).map(([k,v])=>[k,round(v)]).filter(([,v])=>v>0))
  return {cpuPercentOfOneCore:round(cpuTotal),memoryMiB:round(memTotal),cpu:tidy(cpu),memory:tidy(mem),gpu:tidy(gpu)}
}
const blank=http.createServer((q,r)=>{r.setHeader('content-type','text/html');r.end('<video muted playsinline></video>')}).listen(0,'127.0.0.1')
await once(blank,'listening')
const result={}
const media=clip=>['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream','--use-file-for-fake-video-capture='+path.resolve(clips,clip)]
async function launchOld(clip){
  const server=spawn(path.join(app,'node.exe'),[path.join(app,'server.cjs'),'--serve'],{stdio:['ignore','pipe','inherit'],windowsHide:true})
  const url=(await once(server.stdout,'data'))[0].toString().trim()
  const host=await chromium.launchServer({channel:'msedge',headless:true,args:[...flags,...media(clip)]})
  const page=await (await chromium.connect(host.wsEndpoint())).newPage({viewport:{width:1220,height:770}})
  await page.goto(url)
  return {page,roots:[server.pid,host.process().pid],async close(){await host.close();server.kill()}}
}
async function run(clip,scenarios){
  const old=fs.existsSync(path.join(app,'node.exe')),studio=await (old?launchOld(clip):launch(app,media(clip)))
  const viewerHost=await chromium.launchServer({channel:'msedge',headless:true,args:['--use-fake-ui-for-media-stream']})
  const viewer=await chromium.connect(viewerHost.wsEndpoint()),roots=studio.roots??[studio.pid]
  try{
    const p=studio.page,errors=[]
    p.on('pageerror',e=>errors.push(e.message))
    await p.addInitScript(()=>{
      const stats=window.stats={draws:0,frames:0,poses:0,hands:0,onGpu:0}
      const raf=WebGL2RenderingContext.prototype
      for(const key of ['drawElements','drawArrays']){const old=raf[key];raf[key]=function(...a){stats.draws++;return old.apply(this,a)}}
      const clear=raf.clear;raf.clear=function(...a){if(!this.getParameter(this.FRAMEBUFFER_BINDING))stats.frames++;return clear.apply(this,a)}
      window.chrome?.webview?.addEventListener('message',({data})=>{
        if(data.gpu)stats.onGpu++
        if(data.type==='track-result'&&data.face.faceLandmarks.length){stats.poses++;if(data.hands?.landmarks.length===2)stats.hands++}
      })
      const post=Worker.prototype.postMessage,seen=new WeakSet()
      Worker.prototype.postMessage=function(...a){
        if(!seen.has(this)){seen.add(this);this.addEventListener('message',({data})=>{if(data.pose){stats.poses++;if(data.pose.leftHand&&data.pose.rightHand)stats.hands++}})}
        return post.apply(this,a)
      }
    })
    const opened=performance.now()
    await p.reload();await p.waitForSelector('[data-ready]',{timeout:60000})
    result.readyMs??=Math.round(performance.now()-opened)
    let v
    async function measure(name){
      await p.waitForTimeout(3000)
      const read=async()=>[await p.evaluate(()=>({...stats})),v?await v.evaluate(()=>document.querySelector('video').getVideoPlaybackQuality().totalVideoFrames):0,performance.now()]
      const a=snapshot(),from=await read()
      await p.waitForTimeout(seconds*1000)
      const to=await read(),b=snapshot(),s=(to[2]-from[2])/1000
      const r=result[name]=compare(a,b,roots)
      for(const k in to[0])r[k+'PerSecond']=round((to[0][k]-from[0][k])/s)
      if(v){r.cameraFps=round((to[1]-from[1])/s);const c=compare(a,b,[viewerHost.process().pid]);r.viewerCpu=c.cpuPercentOfOneCore}
      console.error(name,JSON.stringify(r))
    }
    if(scenarios.includes('idle'))await measure('idle')
    if(gpu)await p.evaluate(()=>document.getElementById('gpu').click())
    await p.click('#video')
    await p.waitForFunction(()=>document.querySelector('#video span').textContent==='Stop video',null,{timeout:20000})
    await p.waitForSelector('#status[data-state=tracking]',{timeout:20000})
    v=await viewer.newPage();await v.goto('http://127.0.0.1:'+blank.address().port)
    assert.deepEqual(await v.evaluate(async()=>{
      ;(await navigator.mediaDevices.getUserMedia({video:true})).getTracks().forEach(t=>t.stop())
      const camera=(await navigator.mediaDevices.enumerateDevices()).find(d=>d.label.startsWith('RoomCast Camera'))
      const video=document.querySelector('video')
      video.srcObject=await navigator.mediaDevices.getUserMedia({video:{deviceId:{exact:camera.deviceId},width:1920,height:1080}})
      await video.play();return [video.videoWidth,video.videoHeight]
    }),[1920,1080])
    for(const view of ['front','head'])if(scenarios.includes(view)){
      await p.click('[data-view='+view+']');await p.waitForSelector('[data-view='+view+'][aria-pressed=true]')
      await measure(clip.split('.')[0]+' '+view)
      if(clip==='face.y4m'&&view==='front'){ // As during a call, with another window in use
        await p.evaluate(()=>{document.hasFocus=()=>false});await measure('face front unfocused')
        await p.evaluate(()=>{delete document.hasFocus})
      }
    }
    assert.deepEqual(errors,[])
  }finally{await studio.close();await viewerHost.close()}
}
await run('face.y4m',['idle','front','head'])
await run('hands.y4m',['front'])
blank.close()
console.log(JSON.stringify(result,null,1))
