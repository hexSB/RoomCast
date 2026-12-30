'use strict'
const {spawn:realSpawn}=require('node:child_process')

const maxImage=8*1024*1024
const maxId=0xffffffff
const decimal=/^[1-9][0-9]{0,9}$/
const action=/^\/monitors\/(?:(preview)\/([0-9]|1[0-5])|(show|hide|stop|live))\/([1-9][0-9]{0,9})$/
const header=n=>{const b=Buffer.alloc(4);b.writeUInt32BE(n);return b}
const heartbeat=header(0),blank=header(maxId)
const open=res=>res&&!res.destroyed&&!res.writableEnded&&!res.socket?.destroyed

function end(res,status,body){
  if(!open(res))return
  if(!res.headersSent)res.writeHead(status)
  if(res.writableNeedDrain)res.destroy()
  else res.end(body)
}

// Each parser owns at most one incomplete packet, including its wire header.
function framed(emit){
  const prefix=Buffer.alloc(4)
  let packet=prefix, offset=0
  return (bytes,stop,refresh)=>{
    let i=0
    while(i<bytes.length){
      const n=bytes.copy(packet,offset,i,i+packet.length-offset)
      i+=n; offset+=n
      if(offset!==packet.length)continue
      if(packet===prefix){
        const size=prefix.readUInt32BE()
        if(size===0||size===maxId){
          offset=0
          emit(size===0?heartbeat:blank,refresh)
          continue
        }
        if(size<4||size>maxImage)return stop()
        packet=Buffer.allocUnsafe(size+4)
        packet.writeUInt32BE(size)
      }else{
        if(packet.readUInt16BE(4)!==0xffd8||packet.readUInt16BE(packet.length-2)!==0xffd9)return stop()
        emit(packet,refresh)
        packet=prefix;offset=0
      }
    }
  }
}

function createMonitorService(executable,{spawn=realSpawn,anySlot=false,standalone=false}={}){
  let closed=false, sequence=0, listing=null
  const slots=[], displays=new Map()

  function launch(args,res,timeout,consume,finish){
    let child,done=false
    const expire=()=>stop('timeout')
    let timer=setTimeout(expire,timeout).unref()
    function refresh(){
      clearTimeout(timer)
      timer=setTimeout(expire,6000).unref()
    }
    function stop(code){
      if(done)return
      done=true
      clearTimeout(timer)
      if(child){
        child.stdin.end()
        child.stdout.destroy()
        if(child.exitCode==null&&child.signalCode==null&&child.kill('SIGTERM')){
          const force=setTimeout(()=>{
            if(child.exitCode==null&&child.signalCode==null)child.kill('SIGKILL')
          },1000).unref()
          child.once('close',()=>clearTimeout(force))
        }
      }
      finish(code)
    }
    try{child=spawn(executable,args,{stdio:['pipe','pipe','ignore']})}
    catch{stop();return stop}
    res.once('close',()=>stop())
    child.on('error',()=>stop())
    child.stdin.on('error',()=>stop())
    child.stdout.on('error',()=>stop())
    child.stdout.on('data',chunk=>{if(!done)consume(chunk,stop,refresh)})
    child.once('close',code=>stop(code))
    return stop
  }

  function list(res){
    if(listing)return end(res,409)
    displays.clear()
    const output=Buffer.alloc(65536)
    let length=0
    listing={}
    listing.stop=launch(['--monitor-list'],res,20000,(chunk,stop)=>{
      if(length+chunk.length>output.length)return stop()
      length+=chunk.copy(output,length)
    },code=>{
      listing=null
      if(code!==0)return end(res,({3:403,4:409,5:410,timeout:504})[code]||502)
      let items
      try{items=JSON.parse(output.toString('utf8',0,length))}catch{return end(res,502)}
      const dimension=n=>Number.isInteger(n)&&n>0&&n<=65536
      if(!Array.isArray(items)||items.length>64||items.some(d=>
        !d||typeof d.id!=='string'||!decimal.test(d.id)||+d.id>maxId||
        typeof d.name!=='string'||!d.name.length||d.name.length>256||typeof d.builtIn!=='boolean'||
        !dimension(d.width)||!dimension(d.height))||new Set(items.map(d=>d.id)).size!==items.length)return end(res,502)
      // In the bedroom slot 0 is the laptop. A change in macOS display order cannot move
      // a private preview or its shared stream to the other desk surface.
      for(const d of items){
        if(typeof d.key!=='string'||!/^[A-F0-9]{8}(-[A-F0-9]{4}){3}-[A-F0-9]{12}$/.test(d.key))delete d.key
        displays.set(d.id,d)
      }
      res.setHeader('Content-Type','application/json; charset=utf-8')
      end(res,200,JSON.stringify(items.map(({id,name,width,height,builtIn,key})=>({id,name,width,height,builtIn,key}))))
    })
  }

  function revoke(feed,terminal){
    feed.shown=false
    end(feed.live,200,terminal)
    feed.live=null
  }

  function stream(res,id){
    res.writeHead(200,{'Content-Type':'application/octet-stream','X-RoomCast-Feed':String(id)})
    res.flushHeaders()
  }

  // Both receivers reference the same latest packet. Backpressure skips
  // intermediate frames and drain delivers the final, possibly static image.
  function deliver(feed,beat=false){
    if(!open(feed.live)||feed.live.writableNeedDrain||feed.pending)return
    if(feed.dirty){
      feed.dirty=false
      feed.live.write(feed.latest)
    }else if(beat)feed.live.write(heartbeat)
  }

  function preview(res,slot,display,key){
    const item=displays.get(display)
    if(!item||(!anySlot&&item.builtIn!==(slot==='0')))return end(res,403)
    if((standalone&&!key)||(key&&key!==item.key))return end(res,403)
    if(sequence===maxId)return end(res,503)
    // A Bedroom source and a parked custom source may have the same
    // screen number. Replacing either must leave the other capture intact.
    const index=anySlot?Number(slot):16+Number(slot)
    slots[index]?.stop()
    const feed=slots[index]={id:++sequence,preview:res,shown:false,latest:null,live:null}
    stream(res,feed.id)
    function flush(beat=false){
      if(!open(res)||res.writableNeedDrain)return
      if(feed.pending){
        feed.pending=false
        res.write(feed.latest)
        feed.dirty=true
      }else if(beat)res.write(heartbeat)
      deliver(feed,beat)
    }
    res.on('drain',()=>flush())
    const consume=framed((packet,refresh)=>{
      if(packet===blank){
        feed.latest=null;feed.pending=false
        revoke(feed,blank)
        if(!open(res)||res.writableNeedDrain)return feed.stop()
        refresh()
        return res.write(blank)
      }
      // Retain the validated JPEG for reconnects. Exact repeats need only
      // a keepalive, including when a slow reader still owes the first copy.
      if(packet!==heartbeat&&feed.latest?.equals(packet))packet=heartbeat
      if(packet!==heartbeat){
        feed.latest=packet
        feed.pending=true
      }
      if(!res.writableNeedDrain)refresh()
      flush(packet===heartbeat)
    })
    const args=[standalone?'--studio-display':'--monitor-stream',display]
    if(item.key)args.push(item.key)
    feed.stop=launch(args,res,45000,consume,code=>{
      const terminal=[3,4,5].includes(code)?header(0xfffffff0+code):undefined
      slots[index]=null
      feed.latest=null
      revoke(feed,terminal)
      end(res,200,terminal)
    })
  }

  function handle(req,res,role){
    res.setHeader('Cache-Control','no-store')
    res.setHeader('Cross-Origin-Resource-Policy','same-origin')
    res.setHeader('X-Content-Type-Options','nosniff')
    if(closed)return end(res,503)
    if(req.method!=='POST'||(role!=='control'&&role!=='clean'))return end(res,403)
    if(req.headers['transfer-encoding']||Number(req.headers['content-length']||0)!==0)return end(res,400)
    if(req.url==='/monitors/list')return role==='control'?list(res):end(res,403)
    const match=action.exec(req.url)
    if(!match||+match[4]>maxId)return end(res,404)
    const [,start,slot,op,id]=match
    if((role==='clean')!==(op==='live'))return end(res,403)
    if(start)return preview(res,slot,id,req.headers['x-roomcast-display'])
    const feed=slots.find(f=>f?.id===+id)
    if(op==='stop'||op==='hide'){
      if(feed)op==='stop'?feed.stop():revoke(feed)
      return end(res,204)
    }
    if(!feed||!open(feed.preview)||!feed.latest)return end(res,409)
    if(op==='show'){
      if(feed.pending)return end(res,409)
      feed.shown=true
      return end(res,204)
    }
    if(!feed.shown)return end(res,403)
    end(feed.live,200)
    feed.live=res
    res.once('close',()=>{if(feed.live===res)feed.live=null})
    res.on('drain',()=>{if(feed.live===res)deliver(feed)})
    stream(res,feed.id)
    feed.dirty=true
    deliver(feed)
  }

  function setRoom(custom){
    anySlot=custom
    listing?.stop()
    displays.clear()
  }

  function close(){
    closed=true
    setRoom(false)
    for(const feed of slots)feed?.stop()
  }
  return {handle,setRoom,close}
}

module.exports={createMonitorService}
