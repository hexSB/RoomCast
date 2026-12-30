'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const {EventEmitter}=require('node:events')
const {createServer}=require('node:http')
const {createMonitorService}=require('../monitor-service.cjs')

const displays=['101','202'].map((id,i)=>({id,name:'Test '+(i+1),width:1280,height:720,builtIn:i===0}))
const header=n=>{const b=Buffer.alloc(4);b.writeUInt32BE(n);return b}
const beat=header(0), blank=header(0xffffffff)
const frame=n=>Buffer.concat([header(8),Buffer.from([0xff,0xd8,0xff,0xdb,0,n,0xff,0xd9])])

class Response extends EventEmitter{
  headers={}
  packets=[]
  setHeader(key,value){this.headers[key]=value}
  writeHead(status,headers){this.status=status;this.headersSent=true;Object.assign(this.headers,headers)}
  flushHeaders(){this.flushed=true}
  write(data){assert(!this.writableEnded&&!this.destroyed);this.packets.push(Buffer.from(data));return true}
  end(data){if(data)this.write(data);this.writableEnded=true;this.emit('close')}
  destroy(){this.destroyed=true;this.emit('close')}
  drain(){this.writableNeedDrain=false;this.emit('drain')}
  get id(){return this.headers['X-RoomCast-Feed']}
}

function setup(t,onSpawn,options){
  const children=[]
  function spawn(path,args,options){
    assert.equal(path,'test-only')
    assert.deepEqual(options.stdio,['pipe','pipe','ignore'])
    const child=new EventEmitter()
    children.push(child)
    child.args=args
    child.stdout=new EventEmitter()
    child.stdout.destroy=()=>{child.stdout.destroyed=true}
    child.stdin=new EventEmitter()
    child.stdin.end=()=>{child.stdin.ended=true}
    child.send=bytes=>child.stdout.emit('data',bytes)
    child.kill=signal=>{child.signalCode=signal;return true}
    child.done=(code=0)=>{child.exitCode=code;child.emit('close',code)}
    if(onSpawn)queueMicrotask(()=>onSpawn(child))
    return child
  }
  const service=createMonitorService('test-only',{spawn,...options})
  t.after(()=>service.close())
  const latest=()=>children.at(-1)
  function post(path,role='control',method='POST',headers={}){
    const res=new Response()
    service.handle({url:'/monitors/'+path,method,headers},res,role)
    assert.equal(res.headers['Cache-Control'],'no-store')
    assert.equal(res.headers['Cross-Origin-Resource-Policy'],'same-origin')
    return res
  }
  function list(items=displays){
    const res=post('list')
    const bytes=Buffer.from(JSON.stringify(items))
    latest().send(bytes.subarray(0,4))
    latest().send(bytes.subarray(4))
    latest().done()
    return res
  }
  function preview(slot=0,id=displays[slot].id){
    const res=post('preview/'+slot+'/'+id)
    assert.equal(res.status,200)
    assert(res.flushed)
    assert.match(res.id,/^[1-9]\d*$/)
    assert.deepEqual(latest().args,['--monitor-stream',id])
    return res
  }
  const live=id=>post('live/'+id,'clean')
  return {post,service,list,preview,latest,live,children}
}

test('only exact, bodyless, role-scoped requests can launch helpers',t=>{
  const {post,children}=setup(t)
  for(const endpoint of ['list','preview/0/101','show/1','stop/1','hide/1'])
    assert.equal(post(endpoint,'clean').status,403)
  for(const role of ['','reader','CONTROL',null])assert.equal(post('list',role).status,403)
  assert.equal(post('live/1').status,403)
  assert.equal(post('list','control','GET').status,403)
  assert.equal(post('list','control','POST',{'content-length':'17'}).status,400)
  assert.equal(post('list','control','POST',{'transfer-encoding':'chunked'}).status,400)
  for(const path of ['list?x','list/','preview/01/101','preview/16/101','preview/0/0','preview/0/%31',
    'preview/0/4294967296','preview/0/-1','preview/1/1?','show/1/','hide/01','stop/+1','show/1.2'])
    assert.equal(post(path).status,404,path)
  assert.equal(post('preview/0/101').status,403)
  assert.equal(children.length,0)
})

test('enumeration validates fields, excludes extras and invalidates stale IDs',t=>{
  const {list,post,latest}=setup(t)
  const item=displays[0]
  assert.deepEqual(JSON.parse(list([{...item,private:'ignored'}]).packets[0]),[item])
  assert.equal(post('preview/0/202').status,403)
  for(const value of [{},[null],[item,item],[{...item,id:101}],[{...item,id:'01'}],
    [{...item,builtIn:undefined}],[{...item,builtIn:'false'}],[{...item,builtIn:1}],
    [{...item,name:''}],[{...item,height:1.1}],[{...item,width:-1}],[{...item,id:'4294967296'}]]){
    assert.equal(list(value).status,502)
    assert.equal(post('preview/0/101').status,403)
  }
  const waiting=post('list')
  assert.equal(post('list').status,409)
  latest().send(Buffer.alloc(65537))
  assert.equal(waiting.status,502)
  assert.equal(latest().signalCode,'SIGTERM')
  const interrupted=post('list')
  interrupted.destroy()
  latest().send(Buffer.from(JSON.stringify(displays)))
  latest().done()
  assert.equal(post('preview/0/101').status,403)
  assert.equal(list().status,200)
})

test('the laptop gets only the built-in display even when the external screen is first',t=>{
  const {list,post,preview,children}=setup(t)
  assert.equal(list([...displays].reverse()).status,200)
  assert.equal(post('preview/0/202').status,403)
  assert.equal(post('preview/1/101').status,403)
  assert.equal(children.length,1)
  preview(0);preview(1)
  assert.equal(children.length,3)
})

test('imported rooms accept any listed display on any of sixteen screens',t=>{
  const {list,post,preview}=setup(t,undefined,{anySlot:true})
  assert.equal(post('preview/0/202').status,403)
  list()
  const ids=Array.from({length:16},(_,i)=>preview(i,displays[(i+1)%2].id).id)
  assert.equal(new Set(ids).size,16)
  assert.equal(post('preview/3/303').status,403)
})

test('switching rooms keeps existing approvals and restores Bedroom selection rules',t=>{
  const {service,list,post,preview,latest,live}=setup(t)
  list()
  const old=preview()
  latest().send(frame(1))
  assert.equal(post('show/'+old.id).status,204)
  const clean=live(old.id)
  service.setRoom(true)
  assert(!old.writableEnded&&!clean.writableEnded)
  assert.equal(post('preview/0/202').status,403)
  list()
  const custom=preview(0,'202')
  latest().send(frame(2))
  assert.notEqual(custom.id,old.id)
  assert.equal(live(custom.id).status,403)
  service.setRoom(false)
  list()
  assert.equal(post('preview/0/202').status,403)
  assert(!old.writableEnded&&!clean.writableEnded&&!custom.writableEnded)
  assert.equal(post('stop/'+old.id).status,204)
  assert(old.writableEnded&&clean.writableEnded)
  assert.equal(post('show/'+old.id).status,409)
  assert.equal(live(custom.id).status,403)
})

test('a single private frame stays private until Show, then supports replay and blank revocation',t=>{
  const {post,list,preview,live,latest}=setup(t)
  list()
  const control=preview(), child=latest(), id=control.id
  assert.equal(post('show/'+id).status,409)
  child.send(beat)
  for(const byte of frame(1).subarray(0,-1))child.send(Buffer.from([byte]))
  assert.equal(post('show/'+id).status,409)
  child.send(frame(1).subarray(-1))
  assert.deepEqual(control.packets,[beat,frame(1)])
  assert.equal(live(id).status,403)
  assert.equal(post('show/'+id).status,204)
  let clean=live(id)
  assert.deepEqual(clean.packets,[frame(1)])
  child.send(beat)
  assert.deepEqual(clean.packets,[frame(1),beat])
  clean.destroy()
  assert.equal(child.signalCode,undefined)
  clean=live(id)
  assert.deepEqual(clean.packets,[frame(1)])
  assert.equal(post('hide/'+id).status,204)
  assert(clean.writableEnded)
  assert.equal(live(id).status,403)
  post('show/'+id)
  clean=live(id)
  child.send(Buffer.concat([frame(2),blank,frame(3)]))
  assert.deepEqual(clean.packets,[frame(1),frame(2),blank])
  assert(clean.writableEnded)
  assert.equal(live(id).status,403)
  post('show/'+id)
  clean=live(id)
  assert.deepEqual(clean.packets,[frame(3)])
  child.send(blank)
  assert.equal(post('show/'+id).status,409)
  assert.equal(live(id).status,409)
})

test('exact repeats keep both streams alive without replaying pixels or undoing a blank',t=>{
  const {post,list,preview,live,latest}=setup(t)
  list()
  const control=preview(), child=latest(), id=control.id
  child.send(frame(1))
  post('show/'+id)
  const clean=live(id)
  child.send(Buffer.concat([frame(1),frame(2),frame(2)]))
  for(const res of [control,clean])assert.deepEqual(res.packets,[frame(1),beat,frame(2),beat])
  clean.writableNeedDrain=true
  child.send(Buffer.concat([frame(3),frame(3)]))
  clean.drain()
  assert.deepEqual(clean.packets.slice(4),[frame(3)])
  clean.destroy()
  assert.deepEqual(live(id).packets,[frame(3)])
  child.send(Buffer.concat([blank,frame(3)]))
  assert.deepEqual(control.packets.slice(-2),[blank,frame(3)])
  assert.equal(live(id).status,403)
})

test('dual slots, replacement, stale events, stop, disconnect and shutdown isolate sessions',t=>{
  const {post,list,preview,live,latest,service}=setup(t)
  list()
  const a=preview(0), ca=latest(), b=preview(1), cb=latest()
  ca.send(frame(1));cb.send(frame(2))
  post('show/'+a.id);post('show/'+b.id)
  const la=live(a.id), lb=live(b.id)
  const next=preview(0), replacement=latest()
  assert(+next.id>+b.id&&+b.id>+a.id)
  assert(la.writableEnded&&a.writableEnded&&ca.stdin.ended)
  ca.send(frame(3));ca.done(3)
  assert.equal(post('show/'+a.id).status,409)
  assert.equal(post('hide/'+a.id).status,204)
  assert.equal(post('stop/'+a.id).status,204)
  replacement.send(frame(4))
  assert.equal(live(next.id).status,403)
  post('show/'+next.id)
  const ln=live(next.id)
  assert.deepEqual(ln.packets,[frame(4)])
  next.destroy()
  assert(ln.writableEnded&&replacement.stdin.ended)
  cb.send(frame(5))
  assert.deepEqual(lb.packets,[frame(2),frame(5)])
  assert.equal(post('stop/'+b.id).status,204)
  assert(lb.writableEnded&&cb.stdin.ended)
  const fresh=preview(1), child=latest()
  child.send(frame(7))
  post('show/'+fresh.id)
  const clean=live(fresh.id), waiting=post('list'), pending=latest()
  service.close();service.close()
  assert(fresh.writableEnded&&clean.writableEnded&&waiting.writableEnded)
  assert(child.stdin.ended&&pending.stdin.ended)
  assert.equal(post('list').status,503)
})

test('permission, filter, lost display, malformed packets and launch failure fail closed',t=>{
  const {post,list,preview,live,latest}=setup(t)
  for(const [code,status] of [[3,403],[4,409],[5,410],[1,502]]){
    const result=post('list')
    latest().done(code)
    assert.equal(result.status,status)
    list()
    const feed=preview()
    latest().done(code)
    assert(feed.writableEnded)
    assert.deepEqual(feed.packets,code===1?[]:[header(0xfffffff0+code)])
  }
  for(const malformed of [header(8*1024*1024+1),header(0xfffffff4),header(3),
    Buffer.concat([header(5),Buffer.alloc(5)]),Buffer.concat([header(5),Buffer.from([255,216,1,2,3])])]){
    const feed=preview()
    latest().send(frame(1))
    post('show/'+feed.id)
    const clean=live(feed.id)
    latest().send(malformed)
    assert(feed.writableEnded&&clean.writableEnded&&latest().stdin.ended)
    assert.deepEqual(clean.packets,[frame(1)])
  }
  const feed=preview()
  latest().emit('error',new Error('test'))
  assert(feed.writableEnded)
  const unavailable=createMonitorService('test-only',{spawn(){throw Error('simulated')}})
  const res=new Response()
  unavailable.handle({method:'POST',headers:{},url:'/monitors/list'},res,'control')
  assert.equal(res.status,502)
  unavailable.close()
})

test('slow readers skip intermediate frames but receive the final still image on drain',t=>{
  const {post,list,preview,live,latest}=setup(t)
  list()
  const control=preview(), child=latest()
  child.send(frame(1))
  post('show/'+control.id)
  const clean=live(control.id)
  clean.writableNeedDrain=true
  for(let i=2;i<=80;i++)child.send(frame(i))
  assert.equal(clean.packets.length,1)
  clean.drain()
  assert.deepEqual(clean.packets,[frame(1),frame(80)])
  control.writableNeedDrain=true
  for(let i=81;i<=140;i++)child.send(frame(i))
  assert.equal(control.packets.length,80)
  assert.equal(clean.packets.length,2)
  control.drain()
  assert.deepEqual(control.packets.at(-1),frame(140))
  assert.deepEqual(clean.packets.at(-1),frame(140))
  clean.writableNeedDrain=true
  child.send(frame(141))
  post('hide/'+control.id)
  clean.drain()
  assert.deepEqual(clean.packets.at(-1),frame(140))
})

test('45 second first frame allowance then six seconds between complete packets',t=>{
  t.mock.timers.enable({apis:['setTimeout']})
  const {post,list,preview,latest}=setup(t)
  list()
  const first=preview()
  t.mock.timers.tick(44999)
  assert(!first.writableEnded)
  t.mock.timers.tick(1)
  assert(first.writableEnded)
  const second=preview()
  t.mock.timers.tick(42000)
  latest().send(beat)
  t.mock.timers.tick(5000)
  latest().send(frame(1))
  t.mock.timers.tick(5999)
  assert(!second.writableEnded)
  latest().send(header(4))
  t.mock.timers.tick(1)
  assert(second.writableEnded)
  const listing=post('list')
  t.mock.timers.tick(20000)
  assert.equal(listing.status,504)
})

test('loopback HTTP flushes headers before pixels and stops a child on actual client disconnect',{timeout:5000},async t=>{
  const {service,latest}=setup(t,child=>{
    if(child.args[0]==='--monitor-list'){
      child.send(Buffer.from(JSON.stringify(displays)))
      child.done()
    }
  })
  const server=createServer((req,res)=>service.handle(req,res,req.headers['test-role']))
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  t.after(()=>{server.close();server.closeAllConnections()})
  const base='http://127.0.0.1:'+server.address().port+'/monitors/'
  const post=(path,role='control')=>fetch(base+path,{method:'POST',headers:{'test-role':role}})
  assert.deepEqual(await (await post('list')).json(),displays)
  const preview=await post('preview/0/101')
  const id=preview.headers.get('x-roomcast-feed'),child=latest()
  assert.equal(preview.status,200)
  assert.equal(preview.headers.get('cache-control'),'no-store')
  assert.equal(preview.headers.get('cross-origin-resource-policy'),'same-origin')
  assert.match(id,/^[1-9][0-9]*$/)
  const reader=preview.body.getReader()
  child.send(frame(1))
  assert.deepEqual(Buffer.from((await reader.read()).value),frame(1))
  assert.equal((await post('live/'+id,'clean')).status,403)
  assert.equal((await post('show/'+id)).status,204)
  const live=await post('live/'+id,'clean')
  const clean=live.body.getReader()
  assert.deepEqual(Buffer.from((await clean.read()).value),frame(1))
  child.send(beat)
  assert.deepEqual(Buffer.from((await clean.read()).value),beat)
  await reader.cancel()
  assert((await clean.read()).done)
  assert.equal(child.signalCode,'SIGTERM')
  assert.equal((await post('live/'+id,'clean')).status,409)
})

test('standalone capture binds the selected ID to its current UUID',t=>{
  const {post,list,latest,children}=setup(t,null,{standalone:true,anySlot:true})
  const key='00000000-0000-0000-0000-000000000101'
  list([{...displays[0],key}])
  const start=value=>post('preview/1/101','control','POST',{'x-roomcast-display':value})
  assert.equal(start(undefined).status,403)
  assert.equal(start(key.replace('101','202')).status,403)
  assert.equal(children.length,1)
  assert.equal(start(key).status,200)
  assert.deepEqual(latest().args,['--studio-display','101',key])
  list(displays)
  assert.equal(start(key).status,403)
})
