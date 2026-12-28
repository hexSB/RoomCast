// Drive the route RoomCast.exe uses with a fake host, camera and clock.
import assert from 'node:assert/strict'
import {runInNewContext} from 'node:vm'
import {build} from 'esbuild'

const {outputFiles}=await build({entryPoints:['tracking.js'],bundle:true,globalName:'api',write:false})
let now=0,shared,receive,waiting,queue=[],closed=0,removed=0,smallBuffer=false
let refused=0
const sent=[],events=[],poses=[],pixels=new ArrayBuffer(640*480*4)
const settle=()=>new Promise(resolve=>setImmediate(resolve))
const track={stop(){},onended:null}
const webview={
  addEventListener(type,fn){if(type==='message')receive=fn;else shared=fn},
  removeEventListener(){removed++;receive=null},
  postMessage(message){sent.push(message)}
}
// Like the real processor, only the newest frame waits for the reader.
class MediaStreamTrackProcessor{
  readable={getReader:()=>({
    read:()=>queue.length?Promise.resolve({value:queue.pop()}):new Promise(resolve=>{waiting=resolve}),
    async cancel(){waiting?.({done:true})}
  })}
}
async function frame(at,id=0){
  const value={timestamp:at*1000,visibleRect:{width:640,height:480},close(){closed++},
    async copyTo(target,{format}){
      if(smallBuffer)throw TypeError('small')
      assert.equal(format,'RGBA')
      target[0]=id
    }}
  now=at
  if(waiting){const next=waiting;waiting=null;next({value})}
  else queue=[value]
  await settle()
}
const window={isSecureContext:true,Worker(){throw Error('no worker')},createImageBitmap:true,OffscreenCanvas:true,
  chrome:{webview},addEventListener(){},removeEventListener(){}}
const context={URL,DOMException,MediaStreamTrackProcessor,window,performance:{now:()=>now},setTimeout,clearTimeout,
  navigator:{mediaDevices:{getUserMedia:async()=>({getTracks:()=>[track],getVideoTracks:()=>[track]})}},
  document:{createElement:()=>({pause(){}})}}
runInNewContext(outputFiles[0].text,context)
const tracker=context.api.createTracker({onStatus:(...a)=>events.push(a),onPose:pose=>poses.push(pose),onNoGPU:()=>refused++})
const reply=async data=>{receive({data});await settle()}
const face=yaw=>({faceLandmarks:[{10:{x:.5,y:.25,z:0},152:{x:.5,y:.75,z:0},234:{x:.35,y:.5,z:0},454:{x:.65,y:.5,z:0}}],
  facialTransformationMatrixes:[{data:[Math.cos(yaw),0,-Math.sin(yaw),0,0,1,0,0,Math.sin(yaw),0,Math.cos(yaw),0,0,0,-60,1]}],
  faceBlendshapes:[{categories:[]}]})
const result=(at,yaw=0,hands=null)=>reply({type:'track-result',now:at,width:640,height:480,face:face(yaw),hands})
const frames=()=>sent.filter(m=>m.type==='track-frame').map(m=>m.now)
async function start(){
  const started=tracker.start()
  await settle()
  assert.equal(sent.at(-1).type,'track-start')
  await reply({type:'track-ready'})
  await started
}

shared({additionalData:{name:'preview'},getBuffer(){throw Error('not ours')}})
shared({additionalData:{name:'webcam'},getBuffer:()=>pixels})
await start()
assert.deepEqual(events,[['loading'],['searching']])
await frame(0,1)
assert.deepEqual({...sent.at(-1)},{type:'track-frame',now:0,width:640,height:480})
assert.equal(new Uint8Array(pixels)[0],1)
await frame(33,2)
await frame(67,3)
assert.deepEqual(frames(),[0],'one inference at a time')
await result(0)
assert.deepEqual(frames(),[0,67],'only the newest frame survives a slow inference')
assert.equal(new Uint8Array(pixels)[0],3)
await result(0)
assert.equal(poses.length,1,'a late result from an older frame is ignored')
await result(67,.3)
assert.ok(Math.abs(poses.at(-1).yaw-.3)<1e-6)
tracker.recenter()
await frame(100)
await result(100,.3)
assert.ok(Math.abs(poses.at(-1).yaw)<1e-6,'recenter applies in the page')
assert.equal(events.at(-1)[0],'tracking')

// A 60 fps camera is sampled 30 times a second, a jittery 30 fps camera every time.
let before=frames().length
for(let i=0;i<60;i++){await frame(200+i*1000/60);if(frames().at(-1)===Math.round(now))await result(Math.round(now))}
assert.equal(frames().length-before,30)
before=frames().length
for(let i=0;i<30;i++){await frame(1400+i*1000/30+(i%2?-5:5));await result(Math.round(now))}
assert.equal(frames().length-before,30)

tracker.setGPU(true)
assert.deepEqual({...sent.at(-1)},{type:'track-start',hands:true,gpu:true},'the switch works while tracking')
await frame(2433);await result(2433)
assert.equal(refused,0,'the last result from before the switch does not count')
await reply({type:'track-ready'})
for(const at of [2467,2500]){await frame(at);await result(at,.3)}
assert.ok(Math.abs(poses.at(-1).yaw)<1e-6,'switching keeps the center')
assert.equal(refused,1,'say once that the processor took over')

tracker.setHands(false)
assert.deepEqual({...sent.at(-1)},{type:'track-hands',hands:false})
await frame(2533)
tracker.stop()
await settle()
assert.equal(sent.at(-1).type,'track-stop')
assert.equal(removed,1)
await start()
assert.equal(sent.at(-2).hands??sent.at(-1).hands,false,'the hands choice survives a restart')
await reply({type:'track-error',message:'stopped'})
assert.deepEqual(events.at(-1),['error','stopped'])
await start()
smallBuffer=true
await frame(3000)
assert.equal(events.at(-1)[0],'error','a failed copy stops the camera instead of freezing')
assert.equal(sent.at(-1).type,'track-stop')
console.log('PASS native route: ready, newest frame only, 30 Hz, stale results, recenter, hands, stop and errors')
