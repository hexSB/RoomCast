// Compares tracker-test.exe with the browser's WASM tracker on the same 640x480 RGBA frames.
// node tracker-test.mjs <Source/tracker folder> <frames.rgba> <native.jsonl> [graphics card's.jsonl]. Setup is the same as test.mjs.
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import {once} from 'node:events'
import {runInNewContext} from 'node:vm'
import {chromium} from 'playwright-core'
const [folder,clip,file,gpuFile]=process.argv.slice(2),size=640*480*4
const data=fs.openSync(clip,'r'),count=fs.fstatSync(data).size/size
const load=(file,gpu)=>{
  const all=fs.readFileSync(file,'utf8').trim().split('\n').map(line=>JSON.parse(line))
  if(all.length!==count||all.some(r=>r.type!=='track-result'||r.gpu!==gpu))throw Error('The run failed: '+file)
  return all
}
const native=load(file,false),gpu=gpuFile&&load(gpuFile,true)
const server=http.createServer((request,response)=>{
  const url=request.url,mime={'.js':'text/javascript','.wasm':'application/wasm'}
  response.setHeader('Content-Type',mime[path.extname(url)]??(url==='/'?'text/html':'application/octet-stream'))
  if(url==='/'||url==='/favicon.ico')return response.end()
  if(!url.startsWith('/frame/'))return response.end(fs.readFileSync(path.join(folder,path.normalize(url))))
  const frame=Buffer.alloc(size)
  fs.readSync(data,frame,0,size,size*Number(url.slice(7)))
  response.end(frame)
}).listen(0,'127.0.0.1')
await once(server,'listening')
const browser=await chromium.launch({channel:process.platform==='win32'?'msedge':'chrome',headless:true})

// Hands run on the frames where the native tracker chose to run them.
async function wasm(from=0){
  const page=await browser.newPage()
  await page.goto('http://127.0.0.1:'+server.address().port)
  const result=await page.evaluate(async({from,times,runs})=>{
    window.exports={}
    await import('/vision_bundle.js')
    const {FaceLandmarker,HandLandmarker,FilesetResolver}=window.exports,files=await FilesetResolver.forVisionTasks('/wasm')
    const face=await FaceLandmarker.createFromOptions(files,{baseOptions:{modelAssetPath:'/face_landmarker.task'},runningMode:'VIDEO',numFaces:1,outputFaceBlendshapes:true,outputFacialTransformationMatrixes:true})
    const hand=await HandLandmarker.createFromOptions(files,{baseOptions:{modelAssetPath:'/hand_landmarker.task'},runningMode:'VIDEO',numHands:2,minHandPresenceConfidence:.3})
    const all=[]
    let spent=0
    for(let i=from;i<times.length;i++){
      const image=new ImageData(new Uint8ClampedArray(await(await fetch('/frame/'+i)).arrayBuffer()),640,480)
      const bitmap=await createImageBitmap(image),start=performance.now()
      const f=face.detectForVideo(bitmap,times[i]),found=f.faceLandmarks.length
      const h=!found?null:runs[i]?hand.detectForVideo(bitmap,times[i]):undefined
      if(i>from)spent+=performance.now()-start
      bitmap.close()
      all[i]={hands:h&&{landmarks:h.landmarks,worldLandmarks:h.worldLandmarks,handedness:h.handedness},
        face:{faceLandmarks:f.faceLandmarks,faceBlendshapes:f.faceBlendshapes,facialTransformationMatrixes:f.facialTransformationMatrixes.map(m=>({data:[...m.data]}))}}
    }
    return {all,ms:spent/(times.length-from-1)}
  },{from,times:native.map(r=>r.now),runs:native.map(r=>!!r.hands)})
  await page.close()
  return result
}

const code=fs.readFileSync(path.join(folder,'pose.js'),'utf8')
function compare(a,b,from=0){
  const worst={},total={},seen={}
  const add=(name,v)=>{worst[name]=Math.max(worst[name]??0,v);total[name]=(total[name]??0)+v;seen[name]=(seen[name]??0)+1}
  const away=(p,q,x=1,y=1,z=1)=>Math.hypot((p.x-q.x)*x,(p.y-q.y)*y,(p.z-q.z)*z)
  const mappers=[0,1].map(()=>runInNewContext(code+'\ncreatePoseMapper()'))
  for(let i=from;i<count;i++){
    const f=a[i].face,g=b[i].face,h=a[i].hands,k=b[i].hands
    const [p,q]=[a,b].map((r,j)=>mappers[j].measure(r[i].face,r[i].hands,640,480,native[i].now))
    add('face on one side only',Number(f.faceLandmarks.length!==g.faceLandmarks.length))
    if(!f.faceLandmarks.length||!g.faceLandmarks.length)continue
    const m=f.facialTransformationMatrixes[0].data,n=g.facialTransformationMatrixes[0].data
    for(const j of [10,152,234,454])add('face landmarks px',away(f.faceLandmarks[0][j],g.faceLandmarks[0][j],640,480,640))
    f.faceBlendshapes[0].categories.forEach((c,j)=>{
      const d=g.faceBlendshapes[0].categories[j]
      if(c.categoryName!==d.categoryName)throw Error('Blendshapes are in another order')
      add('blendshapes 0-1',Math.abs(c.score-d.score))
    })
    // Chord length stays exact for tiny angles, unlike acos of the trace.
    add('matrix rotation deg',2*Math.asin(Math.min(1,Math.hypot(...[0,1,2,4,5,6,8,9,10].map(j=>m[j]-n[j]))/Math.sqrt(8)))*180/Math.PI)
    add('matrix position cm',Math.hypot(m[12]-n[12],m[13]-n[13],m[14]-n[14]))
    for(const key of ['yaw','pitch','roll','gazeYaw','gazePitch'])add('pose angles deg',Math.abs((p[key]??0)-(q[key]??0))*180/Math.PI)
    for(const key of ['leanX','leanZ'])add('pose lean mm',Math.abs(p[key]-q[key])*1000)
    for(const key of ['blinkL','blinkR','mouth','smile','brow'])add('pose expressions 0-1',Math.abs(p[key]-q[key]))
    for(const key of ['leftHand','rightHand']){
      add('pose hand on one side only',Number(!p[key]!==!q[key]))
      if(!p[key]||!q[key])continue
      add('pose hand mm',away(p[key],q[key])*1000)
      p[key].fingers?.forEach((v,j)=>add('pose fingers 0-1',Math.abs(v-(q[key].fingers?.[j]??0))))
    }
    if(!h||!k)continue
    add('hand count differs',Number(h.landmarks.length!==k.landmarks.length))
    if(h.landmarks.length!==k.landmarks.length)continue
    // Detection order can swap between runs. Pair each hand with the nearest one.
    h.landmarks.forEach((hand,j)=>{
      const l=k.landmarks.map((other,o)=>[away(hand[0],other[0]),o]).sort((x,y)=>x[0]-y[0])[0][1]
      hand.forEach((v,o)=>add('hand landmarks px',away(v,k.landmarks[l][o],640,480,640)))
      h.worldLandmarks[j].forEach((v,o)=>add('hand world mm',away(v,k.worldLandmarks[l][o])*1000))
      const s=h.handedness[j][0],t=k.handedness[l][0]
      add('handedness label differs',Number(s.categoryName!==t.categoryName))
      add('handedness score 0-1',Math.abs(s.score-t.score))
    })
  }
  const round=v=>Number(v.toPrecision(3))
  return Object.fromEntries(Object.keys(worst).map(k=>[k,round(total[k]/seen[k])+' / '+round(worst[k])]))
}
try{
  const first=await wasm(),second=await wasm(),later=await wasm(1)
  const tables={'native vs WASM':compare(native,first.all),...gpu&&{'GPU vs WASM':compare(gpu,first.all),'GPU vs native':compare(gpu,native)},
    'WASM vs itself':compare(second.all,first.all),'WASM started a frame later':compare(later.all,first.all,1)}
  console.log(path.basename(clip),count,'frames,',native.filter(r=>r.hands?.landmarks.length).length,'with hands. WASM',first.ms.toFixed(1),'ms per frame. Mean / worst difference:')
  console.table(Object.fromEntries(Object.keys(tables['native vs WASM']).map(k=>[k,Object.fromEntries(Object.entries(tables).map(([name,t])=>[name,t[k]]))])))
}finally{await browser.close();server.close()}
