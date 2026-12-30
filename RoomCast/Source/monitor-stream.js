// A session-local role key is injected into each top-level document by
// the loopback server. The receiving page can only read published feeds.
function launchKey(){
  if(location.hash.startsWith('#displays=')){
    const key=location.hash.slice(10)
    history.replaceState(null,'',location.pathname)
    sessionStorage.setItem('rc.displaySession',key)
  }
  return sessionStorage.getItem('rc.displaySession')
}
export const monitorKey=document.querySelector('meta[name=roomcast-monitor]')?.content||launchKey()
export function monitorRequest(action,signal,key){
  if(!monitorKey)return Promise.reject(Error('Session ended'))
  return fetch('/monitors/'+action,{method:'POST',cache:'no-store',redirect:'error',
    headers:{'X-RoomCast-Monitor':monitorKey,...(key?{'X-RoomCast-Display':key}:{})},signal})
}

// Input is length-prefixed JPEG from the native process, never from a
// browser video or an IPC payload. Only the slot's own canvas is writable.
export function openMonitor(action,ready,ended,key){
  const session=new AbortController(),{signal}=session
  const canvas=document.createElement('canvas')
  const ctx=canvas.getContext('2d',{alpha:false})
  let watchdog
  const abort=()=>{
    clearTimeout(watchdog)
    session.abort()
    feed.revision=0
    canvas.width=canvas.height=1
  }
  const feed={id:0,canvas,revision:0,abort}
  function failed(code){
    if(signal.aborted)return
    abort()
    ended(code)
  }
  const arm=ms=>{
    clearTimeout(watchdog)
    watchdog=setTimeout(()=>failed(5),ms)
  }
  async function read(){
    const response=await monitorRequest(action,signal,key)
    if(!response.ok)return failed(response.status===403?3:5)
    const id=Number(response.headers.get('x-roomcast-feed'))
    if(!Number.isInteger(id)||id<1||id>0xffffffff)return failed(4)
    feed.id=id
    const reader=response.body.getReader()
    let part,used=0,scratch=new Uint8Array(0)
    const header=new Uint8Array(4),length=new DataView(header.buffer)
    while(!signal.aborted){
      const {done,value}=await reader.read()
      if(done)return failed(5)
      for(let at=0;at<value.length&&!signal.aborted;){
        const target=part||header
        const take=Math.min(target.byteLength-used,value.length-at)
        target.set(value.subarray(at,at+take),used)
        at+=take;used+=take
        if(used!==target.byteLength)continue
        used=0
        arm(6400)
        if(!part){
          const n=length.getUint32(0)
          if(!n)continue
          if(n===0xffffffff)return failed(6)
          if(n>=0xfffffff3&&n<=0xfffffff5)return failed(n-0xfffffff0)
          if(n<4||n>8*1024*1024)return failed(4)
          // Blob snapshots its bytes. Borrow a contiguous frame directly,
          // otherwise reuse one bounded assembly buffer per active stream.
          if(value.length-at>=n){
            part=value.subarray(at,at+n)
            at+=n
          }else{
            if(scratch.length<n)scratch=new Uint8Array(2**Math.ceil(Math.log2(n)))
            part=scratch.subarray(0,n)
            continue
          }
        }
        if(part[0]!==255||part[1]!==216||part.at(-2)!==255||part.at(-1)!==217)return failed(4)
        const image=await createImageBitmap(new Blob([part],{type:'image/jpeg'}))
        part=null
        try{
          if(signal.aborted)return
          if(image.width>2048||image.height>2048||!image.width||!image.height)return failed(4)
          if(canvas.width!==image.width||canvas.height!==image.height){
            canvas.width=image.width;canvas.height=image.height
          }
          ctx.drawImage(image,0,0)
          if(++feed.revision===1)ready()
        }finally{image.close()}
      }
    }
  }
  arm(action.startsWith('live/')?6400:50000)
  read().catch(()=>failed(5))
  return feed
}

// Withdrawn, disconnected and blank feeds disappear on the next draw.
// A monitor with no selected image uses the original material of the desk.
export function receiveMonitors(){
  // A feed may move to a different screen in the new room. Keep its
  // decoder and last frame as long as the controller still sends its ID.
  const feeds=new Map()
  window.addEventListener('pagehide',()=>feeds.forEach(feed=>feed?.abort()),{once:true})
  return ids=>{
    for(const [id,feed] of feeds)if(!ids.includes(id)){
      feed?.abort()
      feeds.delete(id)
    }
    return ids.map(id=>{
      if(!id)return null
      if(!feeds.has(id))feeds.set(id,openMonitor('live/'+id,()=>{},()=>feeds.set(id,null)))
      const feed=feeds.get(id)
      return feed?.revision?feed:null
    })
  }
}
