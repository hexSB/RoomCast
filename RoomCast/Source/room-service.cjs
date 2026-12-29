'use strict'
// Imported rooms and the choices that outlive a session, kept in one local folder.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os')
const {randomUUID}=require('node:crypto')
const {Transform}=require('node:stream')
const {pipeline}=require('node:stream/promises')
const limit=256<<20
const valid=/^[A-Za-z0-9][A-Za-z0-9 _-]{0,59}$/
const base=path.join(os.homedir(),'Library','Application Support')

function createRoomService(folder=process.env.ROOMCAST_DATA||path.join(base,'RoomCast')){
  const rooms=path.join(folder,'Rooms'),settings=path.join(folder,'settings.json')
  const file=name=>path.join(rooms,name+'.glb')
  const exists=name=>valid.test(name)&&fs.existsSync(file(name))
  function read(){
    let saved
    try{saved=JSON.parse(fs.readFileSync(settings,'utf8'))}catch{}
    return {
      room:typeof saved?.room==='string'&&exists(saved.room)?saved.room:'',
      // Display names by room, then by screen. The bedroom's name is empty.
      displays:saved?.displays&&typeof saved.displays==='object'?saved.displays:{}
    }
  }
  function chosen(room){
    const names=read().displays[room]
    return Array.from({length:16},(_,i)=>typeof names?.[i]==='string'?names[i]:'')
  }
  function save(change){
    const next=settings+'.'+randomUUID()
    fs.mkdirSync(folder,{recursive:true})
    fs.writeFileSync(next,JSON.stringify({...read(),...change}))
    fs.renameSync(next,settings)
  }
  function list(){
    let names=[]
    try{names=fs.readdirSync(rooms)}catch{}
    return names.filter(n=>n.endsWith('.glb')).map(n=>n.slice(0,-4)).filter(n=>valid.test(n)).sort()
  }
  // One controller per Equibop session. Both renderers read the same file
  // before changing the saved choice or withdrawing any existing displays.
  let pending=null
  function cancel(){
    if(pending?.part)fs.rmSync(pending.part,{force:true})
    pending=null
  }
  function sendRoom(res,src){
    if(!src){res.writeHead(204);return res.end()}
    const stat=fs.statSync(src,{throwIfNoEntry:false})
    if(!stat?.isFile()){res.writeHead(404);return res.end()}
    res.writeHead(200,{'Content-Type':'model/gltf-binary','Content-Length':stat.size,
      'Cache-Control':'no-store','Cross-Origin-Resource-Policy':'same-origin'})
    fs.createReadStream(src).on('error',()=>res.destroy()).pipe(res)
  }
  function stagedRoom(res){
    if(!pending){res.writeHead(404);return res.end()}
    sendRoom(res,pending.src)
  }
  // Importing the same name again replaces that room, so a new version is one step.
  async function add(req,name,paired){
    const size=Number(req.headers['content-length'])
    if(!valid.test(name))return 400
    if(!(size>20&&size<=limit))return 413
    fs.mkdirSync(rooms,{recursive:true})
    const part=path.join(rooms,randomUUID()+'.part')
    try{
      let first=true
      await pipeline(req,new Transform({transform(chunk,_,done){
        const bad=first&&chunk.toString('latin1',0,4)!=='glTF'
        first=false
        done(bad?Object.assign(Error('Not a GLB'),{status:415}):null,chunk)
      }}),fs.createWriteStream(part,{flags:'wx'}))
      if(paired){
        cancel()
        pending={name,part,src:part}
        return 204
      }
      fs.renameSync(part,file(name))
    }catch(e){
      fs.rmSync(part,{force:true})
      if(e.status)return e.status
      throw e
    }
    save({room:name})
    return 204
  }
  async function handle(req,res,room,activate){
    const url=new URL(req.url,'http://local'),name=url.searchParams.get('name')??''
    let status=404,body
    try{
      if(url.pathname==='/rooms/list'){
        status=200
        body=JSON.stringify({room:activate?room:read().room,displays:chosen(room),rooms:list()})
      }else if(url.pathname==='/rooms/read'){
        if(name&&!exists(name))status=404
        else{
          const src=name&&file(name)
          if(activate){
            cancel()
            pending={name,src}
          }
          return sendRoom(res,src)
        }
      }else if(url.pathname==='/rooms/cancel'&&activate){
        cancel()
        status=204
      }else if(url.pathname==='/rooms/use'){
        if(activate&&pending?.name!==name)status=409
        else if(!name||pending?.part||exists(name)){
          if(pending?.part)fs.renameSync(pending.part,file(name))
          save({room:name})
          pending=null
          activate?.(name)
          status=204
        }
      }else if(url.pathname==='/rooms/import')status=await add(req,name,!!activate)
      else if(url.pathname==='/rooms/display'){
        const slot=url.searchParams.get('slot')
        status=400
        if(/^([0-9]|1[0-5])$/.test(slot)&&name.length<=256){
          save({displays:{...read().displays,[room]:chosen(room).with(Number(slot),name)}})
          status=204
        }
      }
    }catch(e){console.error(e);status=500}
    if(res.destroyed)return
    // An upload refused early still has bytes on the way.
    res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store',
      'Cross-Origin-Resource-Policy':'same-origin',...(req.complete?{}:{Connection:'close'})})
    res.end(body)
  }
  return {handle,read,file,stagedRoom,cancel}
}
module.exports={createRoomService}
