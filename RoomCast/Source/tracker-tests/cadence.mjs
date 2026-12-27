// Drive the real camera scheduler with a synthetic clock and a slow worker.
import assert from 'node:assert/strict'
import {runInNewContext} from 'node:vm'
import {build} from 'esbuild'

const {outputFiles}=await build({entryPoints:['tracking.js'],bundle:true,globalName:'api',write:false})
let now=0,callback,worker,id=0
const timers=new Map(),sent=[]
const video={
  currentTime:0,readyState:2,play:async()=>{},pause(){},
  requestVideoFrameCallback(fn){callback=fn;return 1},
  cancelVideoFrameCallback(){callback=null}
}
class Worker{
  constructor(){worker=this}
  postMessage({type,bitmap,now}){
    if(type==='init')this.onmessage({data:{type:'ready'}})
    if(type==='frame')sent.push([now,bitmap.frame])
  }
  done(){this.onmessage({data:{type:'result',pose:null}})}
  terminate(){}
}
const context={
  Worker,URL,DOMException,performance:{now:()=>now},
  navigator:{mediaDevices:{getUserMedia:async()=>({getTracks:()=>[],getVideoTracks:()=>[]})}},
  document:{baseURI:'http://localhost/',createElement:()=>video},
  window:{isSecureContext:true,Worker,createImageBitmap:true,OffscreenCanvas:true,
    addEventListener(){},removeEventListener(){}},
  createImageBitmap:async v=>({frame:v.currentTime}),
  clearTimeout:key=>timers.delete(key),
  setTimeout(fn,ms){timers.set(++id,{fn,at:now+ms});return id}
}
runInNewContext(outputFiles[0].text,context)
const tracker=context.api.createTracker({onStatus(){},onPose(){}})
async function advance(t,frame){
  now=t
  for(const [key,timer] of timers)if(timer.at<=now){
    timers.delete(key)
    timer.fn()
  }
  if(frame!==undefined){video.currentTime=frame;callback()}
  await Promise.resolve()
}
await tracker.start()
await advance(0)
worker.done()
await advance(19,1)
await advance(25,2)
assert.deepEqual(sent,[[0,0]])
await advance(34)
assert.deepEqual(sent,[[0,0],[34,2]],'an early camera callback must not cost a whole interval')
await advance(69,3)
await advance(78,4)
assert.equal(sent.length,2,'one inference at a time')
worker.done()
await advance(79)
assert.deepEqual(sent.at(-1),[78,4],'only the latest sample survives backpressure')
worker.done()
await advance(104)
tracker.poll(now)
assert.equal(sent.length,3,'the scene clock cannot resubmit a stale frame')
video.currentTime=5
tracker.poll(now)
await Promise.resolve()
assert.deepEqual(sent.at(-1),[104,5],'a missed compositor callback is recovered')
worker.done()
await advance(115,6)
tracker.stop()
assert.equal(timers.size,0)
assert.equal(callback,null)
await advance(150)
tracker.poll(now)
assert.equal(sent.length,4)
console.log('PASS early frames, latest-only inference and timer cleanup')
