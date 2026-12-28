// The packaged Mac app on a synthetic webcam: the native tracker, the switch, a helper that dies, and who may use it.
import assert from 'node:assert/strict'
import {execFileSync,spawn} from 'node:child_process'
import {once} from 'node:events'
import {request} from 'node:http'
import {start} from '../harness.mjs'
const {page:p,close,url,errors,outside,server}=await start({fixture:true})
const helpers=()=>execFileSync('ps',['-Ao','pid=,ppid=,command='],{encoding:'utf8',maxBuffer:1e8}).split('\n').map(l=>l.trim().split(/\s+/)).filter(l=>l[1]==server.pid&&l.at(-1)==='--track').map(l=>Number(l[0]))
const until=async(fn,what)=>{for(let i=0;i<150;i++){if(await fn())return;await p.waitForTimeout(50)}assert.fail(what)}
const tracks=async(native)=>{
  await p.waitForSelector('#status[data-state=tracking]',{timeout:20000})
  await p.evaluate(()=>{seen.native=seen.worker=0})
  await until(()=>p.evaluate(k=>seen[k]>10,native?'native':'worker'),'no poses from the '+(native?'chip':'worker'))
  assert.equal(await p.evaluate(k=>seen[k],native?'worker':'native'),0,'one tracker at a time')
  assert.equal(helpers().length,native?1:0)
}
try{
  for(const at of ['track','track/stop'])for(const headers of [{},{Origin:url.slice(0,-1),'Sec-Fetch-Site':'same-origin'},{Origin:'https://example.invalid','Sec-Fetch-Site':'same-origin','x-roomcast-track':'1'}])
    assert.equal((await fetch(url+at,{method:'POST',headers})).status,403)
  await p.evaluate(()=>{
    Object.assign(settings,{visible:true,left:true,right:true})
    window.seen={native:0,worker:0}
    const json=Response.prototype.json
    Response.prototype.json=async function(){const d=await json.call(this);if(d?.type==='track-result'&&d.gpu&&d.hands?.landmarks.length===2)seen.native++;return d}
    const post=Worker.prototype.postMessage,known=new WeakSet()
    Worker.prototype.postMessage=function(...a){
      if(!known.has(this)){known.add(this);this.addEventListener('message',({data})=>{if(data.pose?.leftHand&&data.pose.rightHand)seen.worker++})}
      return post.apply(this,a)
    }
  })
  assert(await p.isChecked('#gpu'))
  await p.click('#camera')
  await tracks(true)
  console.log('tracks natively')
  await p.click('#camera')
  await until(()=>!helpers().length,'the helper outlived the camera')
  await p.click('#camera')
  await tracks(true)
  console.log('stop ends the helper, start again')
  // Another page, a picture of the wrong size and an empty one.
  const wrong=await p.evaluate(async()=>{
    const frame=new Uint8Array(17);new Uint32Array(frame.buffer,0,4).set([640,480,1,1])
    const post=(body,id)=>fetch('/track',{method:'POST',headers:{'X-RoomCast-Track':id},body}).then(r=>r.status)
    return [await post(frame,'other'),await post(new Uint8Array(4),'other')]
  })
  assert.deepEqual(wrong,[409,413])
  await tracks(true)
  // A new helper takes over when one dies between pictures. When it dies during one the worker does.
  await until(async()=>{
    for(const pid of helpers())try{process.kill(pid,'SIGKILL')}catch{}
    return p.evaluate(()=>document.getElementById('hint').textContent.includes('cannot run'))
  },'no notice')
  await tracks(false)
  assert.equal(await p.evaluate(()=>cameras.length),2,'the camera stays open')
  console.log('goes on in the worker when the helper dies')
  const flip=()=>p.evaluate(()=>document.getElementById('gpu').click())
  await flip();await tracks(false)
  await flip();await tracks(true)
  console.log('switch off and on')
  await p.click('#camera')
  await until(()=>!helpers().length,'the helper outlived the camera')
  assert(await p.evaluate(()=>cameras.every(t=>t.readyState==='ended')))
  assert.deepEqual([errors,outside],[[],[]])
}finally{await close()}

// In an Equibop session only the private controls may track.
const room=spawn('../RoomCast.app/Contents/MacOS/RoomCast',['--equibop'],{stdio:['pipe','pipe','inherit']})
try{
  const {port,ticket}=JSON.parse((await once(room.stdout,'data'))[0]),origin='http://127.0.0.1:'+port
  const ask=(path,method,headers,body)=>new Promise((done,no)=>request(origin+path,{method,headers:{'X-RoomCast-Session':ticket,...headers}},r=>{
    let text='';r.on('data',d=>text+=d).once('end',()=>done([r.statusCode,text]))}).once('error',no).end(body))
  const key=async page=>(await ask(page,'GET',{'Sec-Fetch-Dest':'document','Sec-Fetch-Mode':'navigate'}))[1].match(/roomcast-monitor" content="([^"]+)/)[1]
  const black=Buffer.alloc(16+64*64*4);[64,64,1,1].forEach((n,i)=>black.writeUInt32LE(n,i*4))
  const track=k=>ask('/track','POST',{Origin:origin,'Sec-Fetch-Site':'same-origin','X-RoomCast-Track':'1','X-RoomCast-Monitor':k,'Content-Length':black.length},black)
  assert.equal((await track(''))[0],403)
  assert.equal((await track(await key('/clean')))[0],403)
  const [status,text]=await track(await key('/control'))
  assert.equal(status,200);assert.equal(JSON.parse(text).gpu,true)
  console.log('PASS Mac tracking')
}finally{room.stdin.end()}
