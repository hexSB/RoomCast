// Full monitors have a stable OS identity. A browser tab or window does not.
import {monitorKey,monitorRequest,openMonitor} from './monitor-stream.js'

// Native Mac choices belong to the app, including when the port changes.
// Cache them for synchronous updates, keeping the most recent write last.
export async function loadDisplays(hint){
  if(!monitorKey||window.chrome?.webview)return
  // A failed read must not revive a stale live choice from this port.
  try{
    for(let i=0;i<16;i++){
      const key='rc.screen.'+i
      try{if(JSON.parse(localStorage.getItem(key))?.key)localStorage.removeItem(key)}
      catch{localStorage.removeItem(key)}
    }
    const r=await monitorRequest('preferences',AbortSignal.timeout(5000))
    if(!r.ok)throw Error('Preferences unavailable')
    const items=await r.json()
    items.forEach((d,i)=>{if(d)localStorage.setItem('rc.screen.'+i,JSON.stringify(d))})
  }catch{hint('Could not load your saved displays.')}
}

export function nativeDisplays(){
  const host=window.chrome?.webview
  if(host?.postMessage)return windowsDisplays(host)
  if(!monitorKey)return null
  let writing=Promise.resolve()
  return {
    save(items){
      const data=JSON.stringify(items)
      writing=writing.catch(()=>{}).then(async()=>{
        const r=await fetch('/monitors/preferences',{method:'POST',keepalive:true,redirect:'error',
          headers:{'X-RoomCast-Monitor':monitorKey,'X-RoomCast-Choices':data}})
        if(!r.ok)throw Error('Could not save displays')
      })
      return writing
    },
    // Chrome has six HTTP connections to the studio, including presence,
    // activity, camera and the requests that upload and track each frame.
    limit:2,
    async list(){
      const response=await monitorRequest('list',AbortSignal.timeout(10000))
      if(!response.ok)throw Error('Cannot list displays')
      return response.json()
    },
    open(slot,d,ready,ended){
      return openMonitor('preview/'+slot+'/'+d.id,ready,ended,d.key)
    }
  }
}

function windowsDisplays(host){
  const feeds=new Map()
  let sequence=0,listed
  host.addEventListener('sharedbufferreceived',event=>{
    const info=event.additionalData
    if(info?.name!=='display')return
    const feed=feeds.get(info.request),buffer=event.getBuffer()
    if(!feed)return host.releaseBuffer(buffer)
    feed.buffer=buffer
    feed.canvas.width=info.width
    feed.canvas.height=info.height
    feed.image=new ImageData(new Uint8ClampedArray(buffer),info.width,info.height)
  })
  host.addEventListener('message',({data})=>{
    if(data.type==='display-list')return listed?.(data.items)
    const feed=feeds.get(data.request)
    if(!feed)return
    if(data.type==='display-ended')return feed.ended(5)
    if(data.type!=='display-frame')return
    if(!feed.image)return feed.ended(5)
    feed.context.putImageData(feed.image,0,0)
    if(++feed.revision===1)feed.ready()
    clearTimeout(feed.timer)
    feed.timer=setTimeout(feed.next,67)
  })
  return {
    limit:16,
    list(){
      return new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>{listed=null;reject(Error('No display list'))},5000)
        listed=items=>{clearTimeout(timer);listed=null;resolve(items)}
        host.postMessage({type:'display-list'})
      })
    },
    open(slot,d,ready,ended){
      const canvas=document.createElement('canvas'),request=++sequence
      const send=type=>host.postMessage({type,slot,request,...(type==='display-start'?{key:d.key}:{})})
      const feed={canvas,context:canvas.getContext('2d'),revision:0,ready,ended,
        next(){
          send('display-next')
          feed.timer=setTimeout(()=>ended(5),6000)
        },
        abort(){
          feeds.delete(request)
          clearTimeout(feed.timer)
          send('display-stop')
          if(feed.buffer)host.releaseBuffer(feed.buffer)
          canvas.width=canvas.height=1
        }}
      feeds.set(request,feed)
      feed.timer=setTimeout(()=>ended(5),10000)
      send('display-start')
      return feed
    }
  }
}
