// Encodes the drawn room and hands it to the native camera feeder over loopback.
import {makeWindowsVideo} from './windows-video.js'
const width=1920,height=1080,fps=30 // Matches the camera's only size and a normal webcam rate.
export function makeVideo(canvas,onState){
  if(window.chrome?.webview)return makeWindowsVideo(canvas,onState)
  let run=null
  const post=(path,body,signal)=>fetch(path,{method:'POST',headers:{'X-RoomCast':'camera'},body,signal})
  function stop(state='off'){
    const old=run
    if(!old)return
    run=null
    old.abort.abort()
    if(old.encoder&&old.encoder.state!=='closed')old.encoder.close()
    onState(state)
  }
  function begin(r){
    let sending=Promise.resolve()
    function send(type,data){
      const body=new Uint8Array(1+data.byteLength)
      body[0]=type
      if(ArrayBuffer.isView(data))body.set(new Uint8Array(data.buffer,data.byteOffset,data.byteLength),1)
      else body.set(new Uint8Array(data),1)
      r.waiting++
      sending=sending.then(async()=>{
        if(run!==r)return
        if(!(await post('/camera/frame',body,r.abort.signal)).ok)throw new Error('Camera feed closed')
        r.waiting--
        // Chrome's encoder can take a few seconds to deliver its first frame.
        if(type===1&&!r.live&&run===r){r.live=true;onState('live')}
      }).catch(()=>{if(run===r)stop('failed')})
    }
    r.surface=new OffscreenCanvas(width,height)
    r.context=r.surface.getContext('2d',{alpha:false})
    r.encoder=new VideoEncoder({
      output(chunk,meta){
        if(meta?.decoderConfig?.description)send(0,meta.decoderConfig.description)
        const data=new Uint8Array(chunk.byteLength)
        chunk.copyTo(data)
        send(1,data)
      },
      error(e){console.error(e);if(run===r)stop('failed')}
    })
    r.encoder.configure({codec:'avc1.64002a',width,height,framerate:fps,bitrate:20e6,latencyMode:'realtime',avc:{format:'avc'}})
  }
  async function start(){
    if(run)return
    const r=run={abort:new AbortController(),waiting:0,busy:0,frames:0,due:0}
    onState('starting')
    try{
      while(run===r){
        const response=await post('/camera',null,r.abort.signal)
        // 409 means an earlier studio page is still letting go of the camera.
        if(response.ok){
          const reader=response.body.pipeThrough(new TextDecoderStream()).getReader()
          let text=''
          for(;;){
            const {value,done}=await reader.read()
            if(done||run!==r)break
            text+=value
            if(!r.encoder&&text==='live\n'){begin(r);onState('starting')}
          }
          if(run!==r)return
          const state=text.trim()
          if(state!=='approve'&&state!=='install')return stop(state==='denied'||state==='missing'?state:'failed')
          onState(state)
        }else if(response.status!==409||++r.busy>4)return stop('failed')
        await new Promise(done=>setTimeout(done,1500))
      }
    }catch(e){
      if(run===r){console.error(e);stop('failed')}
    }
  }
  // Call right after drawing, before the WebGL buffer is cleared.
  function frame(now){
    const r=run
    // Skip whole frames before encoding. Dropping encoded ones would break the picture.
    if(!r?.encoder||now<r.due-4||r.encoder.encodeQueueSize>1||r.waiting>3)return
    r.due=Math.max(r.due+1000/fps,now)
    r.context.drawImage(canvas,0,0,width,height)
    const picture=new VideoFrame(r.surface,{timestamp:Math.round(now*1000)})
    r.encoder.encode(picture,{keyFrame:r.frames++%(fps*2)===0})
    picture.close()
  }
  return {start,stop,frame,setup:()=>post('/camera/setup'),get on(){return !!run}}
}
