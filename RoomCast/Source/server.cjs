'use strict'
// Loopback only. No telemetry, accounts, or recording. The only files written are
// imported rooms and the saved choices in room-service.cjs.
const {createServer}=require('node:http')
const fs=require('node:fs'), path=require('node:path'), os=require('node:os')
const {spawn}=require('node:child_process'), {createInterface}=require('node:readline')
const studio=path.join(__dirname,'Studio')
const types={'.js':'text/javascript; charset=utf-8','.css':'text/css','.svg':'image/svg+xml','.html':'text/html; charset=utf-8','.glb':'model/gltf-binary','.wasm':'application/wasm','.webp':'image/webp','.bin':'application/octet-stream','.task':'application/octet-stream','.json':'application/json','.txt':'text/plain'}
const name='127.0.0.1'
const native=path.join(__dirname,'..','MacOS','RoomCast')
const room=process.argv.includes('--equibop')
const ticket=room?require('node:crypto').randomUUID():null
// The browser process adds the session ticket. Each top-level page also
// receives its own role key. A clean renderer cannot list, start or publish
// displays, and a control page cannot upload pictures to the monitor route.
const keys=room?{control:require('node:crypto').randomUUID(),clean:require('node:crypto').randomUUID()}:null
const rooms=require('./room-service.cjs').createRoomService()
// Both pages of one Equibop session must draw the same room.
let sessionRoom=room?rooms.read().room:null
// Only the bedroom ties the built-in display to its laptop.
const service=room||process.argv.includes('--serve')
// The app launch carries a fresh capability in the URL fragment. A visit to
// localhost, including from another browser, cannot start a native capture.
const studioKey=service?null:require('node:crypto').randomUUID()
const monitors=room||studioKey?require('./monitor-service.cjs').createMonitorService(native,
  {anySlot:!room||!!sessionRoom,standalone:!room}):null
let host,child,shutdown,connected=0
function activity(res){
  const feed=spawn(native,['--desk-activity'],{stdio:['ignore','pipe','ignore']})
  res.writeHead(200,{'Content-Type':'application/x-ndjson','Cache-Control':'no-store','Cross-Origin-Resource-Policy':'same-origin'})
  res.once('close',()=>{if(feed.exitCode===null)feed.kill()})
  feed.once('error',()=>res.end())
  feed.stdout.on('error',()=>res.end()).pipe(res)
}
// One native process owns the outgoing camera. Its input closes with the studio's request.
let camera
function openCamera(res){
  if(camera){res.writeHead(409);return res.end()}
  const feed=camera=spawn(native,['--camera'],{stdio:['pipe','pipe','ignore']})
  res.writeHead(200,{'Content-Type':'text/plain','Cache-Control':'no-store','Cross-Origin-Resource-Policy':'same-origin'})
  const ended=()=>{if(camera===feed)camera=null;res.end()}
  res.once('close',()=>feed.stdin.end())
  feed.once('error',ended).once('close',ended)
  feed.stdin.on('error',()=>{})
  feed.stdout.pipe(res,{end:false})
}
function cameraFrame(req,res){
  const size=Number(req.headers['content-length'])
  if(!(size>=2&&size<=8<<20)){res.writeHead(413);return res.end()}
  const parts=[]
  req.on('data',d=>parts.push(d)).once('end',()=>{
    const done=error=>{res.writeHead(error?409:204);res.end()}
    if(!camera?.stdin.writable)return done(true)
    const header=Buffer.alloc(4)
    header.writeUInt32BE(size)
    // Replying after the write lets a slow camera hold back the studio.
    camera.stdin.write(Buffer.concat([header,...parts]),done)
  })
}
// One native process tracks for one page. It starts with the first picture and ends when they stop.
// Each reply carries its own result: a stream would hold one of the browser's six connections.
let tracking
function endTracking(){
  const t=tracking
  if(!t)return
  tracking=null
  clearTimeout(t.idle)
  t.feed.kill()
  t.reply?.()
}
function openTracking(id){
  const feed=spawn(native,['--track'],{stdio:['pipe','pipe','ignore']})
  const t=tracking={id,feed}
  const ended=()=>{if(tracking===t)endTracking()}
  feed.once('error',ended).once('close',ended)
  feed.stdin.on('error',()=>{})
  createInterface({input:feed.stdout}).on('line',line=>t.reply?.(line))
}
function trackFrame(req,res,id){
  const size=Number(req.headers['content-length'])
  if(!(size>16&&size<=8<<20)){res.writeHead(413);return res.end()}
  const parts=[]
  req.on('data',d=>parts.push(d)).once('end',()=>{
    const body=Buffer.concat(parts)
    const busy=tracking&&(tracking.id!==id||tracking.reply)
    // The helper reads as many bytes as the picture says, so a wrong size must not reach it.
    if(busy||body.length!==16+body.readUInt32LE(0)*body.readUInt32LE(4)*4){res.writeHead(409);return res.end()}
    if(!tracking)openTracking(id)
    const t=tracking
    clearTimeout(t.idle)
    t.idle=setTimeout(endTracking,10000)
    t.reply=line=>{
      t.reply=null
      res.writeHead(line?200:409,{'Content-Type':'application/json','Cache-Control':'no-store','Cross-Origin-Resource-Policy':'same-origin'})
      res.end(line)
    }
    t.feed.stdin.write(body)
  })
}
const obsPages={
  settings:'x-apple.systempreferences:com.apple.LoginItems-Settings.extension',
  download:'https://obsproject.com/download'
}
function closeAfter(delay){
  clearTimeout(shutdown)
  shutdown=setTimeout(()=>{
    if(connected)return
    server.close();server.closeAllConnections()
  },delay)
}
const server=createServer((req,res)=>{
  function reject(code){res.writeHead(code);res.end()}
  if(!host||req.headers.host!==host)return reject(403)
  const raw=req.url.split('?')[0]
  // The isolated Equibop session gets its own port, session header and two entry points.
  if(room){
    if(req.headers['x-roomcast-session']!==ticket)return reject(403)
    if(raw==='/'||raw.endsWith('.html')||raw==='/presence')return reject(404)
    if(raw.startsWith('/monitors/')){
      if(req.method!=='POST'||req.headers.origin!=='http://'+host||req.headers['sec-fetch-site']!=='same-origin'||
         req.headers['transfer-encoding']||Number(req.headers['content-length']??0)!==0)return reject(403)
      const role=Object.keys(keys).find(k=>keys[k]===req.headers['x-roomcast-monitor'])
      if(!role)return reject(403)
      return monitors.handle(req,res,role)
    }
  }else if(raw==='/clean'||raw==='/control'||raw==='/clean.html'||raw==='/clean.js')return reject(404)
  if(!room&&raw.startsWith('/monitors/')){
    if(!studioKey)return reject(404)
    if(req.method!=='POST'||req.headers['x-roomcast-monitor']!==studioKey||req.headers.origin!=='http://'+host||
       req.headers['sec-fetch-site']!=='same-origin'||req.headers['transfer-encoding']||
       Number(req.headers['content-length']??0)!==0)return reject(403)
    if(raw==='/monitors/preferences'){
      const value=req.headers['x-roomcast-choices']
      if(value!==undefined){
        try{rooms.screens(JSON.parse(value))}catch{return reject(400)}
        return reject(204)
      }
      res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'})
      return res.end(JSON.stringify(rooms.screens()))
    }
    if(raw!=='/monitors/list'&&!raw.startsWith('/monitors/preview/'))return reject(403)
    return monitors.handle(req,res,'control')
  }
  if(raw==='/desk-input'){
    if(req.method!=='POST'||req.headers.origin!=='http://'+host||
        req.headers['sec-fetch-site']!=='same-origin'||req.headers['x-roomcast']!=='desk')return reject(403)
    return activity(res)
  }
  if(!room&&(raw==='/camera'||raw.startsWith('/camera/'))){
    if(req.method!=='POST'||req.headers.origin!=='http://'+host||
        req.headers['sec-fetch-site']!=='same-origin'||req.headers['x-roomcast']!=='camera')return reject(403)
    if(raw==='/camera')return openCamera(res)
    if(raw==='/camera/frame')return cameraFrame(req,res)
    if(raw!=='/camera/setup')return reject(404)
    spawn('/usr/bin/open',[fs.existsSync('/Applications/OBS.app')?obsPages.settings:obsPages.download],{stdio:'ignore'}).on('error',()=>{})
    return reject(204)
  }
  if(raw.startsWith('/rooms/')){
    if(req.method!=='POST'||req.headers.origin!=='http://'+host||
        req.headers['sec-fetch-site']!=='same-origin'||req.headers['x-roomcast']!=='rooms'||
        room&&req.headers['x-roomcast-monitor']!==keys.control)return reject(403)
    return rooms.handle(req,res,sessionRoom??'',room?name=>{
      sessionRoom=name
      monitors.setRoom(!!name)
    }:null)
  }
  if(raw==='/track'||raw==='/track/stop'){
    const id=req.headers['x-roomcast-track']
    if(req.method!=='POST'||req.headers.origin!=='http://'+host||req.headers['sec-fetch-site']!=='same-origin'||
        !id||room&&req.headers['x-roomcast-monitor']!==keys.control)return reject(403)
    if(raw==='/track')return trackFrame(req,res,id)
    if(tracking?.id===id)endTracking()
    return reject(204)
  }
  if(!['GET','HEAD'].includes(req.method))return reject(403)
  if(service&&raw==='/presence'){res.writeHead(204);return res.end()}
  if(raw==='/presence'){
    res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-store','Cross-Origin-Resource-Policy':'same-origin'})
    res.write(': open\n\n')
    connected++
    clearTimeout(shutdown)
    const beat=setInterval(()=>res.write(': active\n\n'),15000)
    res.once('close',()=>{clearInterval(beat);if(--connected===0)closeAfter(5000)})
    return
  }
  if(raw==='/pending.glb'){
    if(!room||req.headers['x-roomcast-monitor']!==keys.clean)return reject(403)
    return rooms.stagedRoom(res)
  }
  const file=raw==='/'||raw==='/control'?'index.html':raw==='/clean'?'clean.html':raw.slice(1)
  if(!/^[a-zA-Z0-9_./-]+$/.test(file)||file.includes('..')||file.startsWith('/'))return reject(400)
  const chosen=raw==='/room.glb'?sessionRoom??rooms.read().room:null
  if(chosen==='')return reject(204)
  const src=chosen?rooms.file(chosen):path.join(studio,file)
  const type=types[path.extname(src)]
  const stat=fs.statSync(src,{throwIfNoEntry:false})
  if(!type||!stat?.isFile())return reject(404)
  let page
  if(room&&(raw==='/control'||raw==='/clean')){
    if(req.headers['sec-fetch-dest']!=='document'||req.headers['sec-fetch-mode']!=='navigate')return reject(403)
    page=Buffer.from(fs.readFileSync(src,'utf8').replace('</head>',
      '<meta name="roomcast-monitor" content="'+keys[raw.slice(1)]+'"></head>'))
  }
  res.writeHead(200,{
    'Content-Type':type,'Content-Length':page?.length??stat.size,
    'Cache-Control':room?'no-store':'no-cache',
    'X-Content-Type-Options':'nosniff',
    'Cross-Origin-Resource-Policy':'same-origin',
    'Content-Security-Policy':raw==='/clean'?
      "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self' blob:; img-src 'self' data: blob:; media-src 'none'; worker-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'":
      "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self' blob:; img-src 'self' data: blob:; media-src 'self' blob:; worker-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
    'Permissions-Policy':file==='index.html'?
      'camera=(self), microphone=(), geolocation=(), display-capture='+(room?'()':'(self)'):
      'camera=(), microphone=(), geolocation=(), display-capture=()',
    'Referrer-Policy':'no-referrer'
  })
  if(req.method==='HEAD')return res.end()
  if(page)return res.end(page)
  fs.createReadStream(src).on('error',()=>res.destroy()).pipe(res)
})
if(room){
  function endSession(){
    rooms.cancel()
    monitors.close()
    endTracking()
    server.close()
    server.closeAllConnections()
    process.stdin.destroy()
  }
  process.stdin.resume()
  process.stdin.once('end',endSession)
  process.once('SIGTERM',endSession)
}
function open(){
  if(host)return
  host=name+':'+server.address().port
  const root='http://'+host+'/'
  if(room){process.stdout.write(JSON.stringify({port:server.address().port,ticket})+'\n');return}
  if(service){console.log(root);return}
  const profile=path.join(os.homedir(),'Library','Application Support','RoomCast','Browser')
  const browser='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  child=spawn(browser,[
    '--user-data-dir='+profile,'--no-first-run','--no-default-browser-check',
    '--disable-backgrounding-occluded-windows','--disable-renderer-backgrounding',
    '--disable-background-timer-throttling','--disable-background-networking',
    '--disable-background-mode','--disable-sync','--disable-extensions',
    '--window-size=1220,850','--app='+root+'#displays='+studioKey
  ],{stdio:'ignore'})
  child.on('error',()=>{server.close();process.exitCode=1})
  child.unref()
  closeAfter(45000)
}
server.on('error',e=>{
  if(e.code==='EADDRINUSE'&&!host&&!service)server.listen(0,name)
  else{console.error(e);process.exitCode=1}
})
server.listen(service?0:51423,name,open)
