// Tracks on the Mac's graphics chip. The native helper gets the pictures over loopback.
export function openMacTracker(receive,onLost){
  const abort=new AbortController()
  const headers={'X-RoomCast-Track':crypto.randomUUID(),'X-RoomCast-Monitor':document.querySelector('meta[name=roomcast-monitor]')?.content??''}
  let body=new Uint8Array(16),started=false
  const post=()=>fetch('/track',{method:'POST',headers,body,signal:abort.signal})
  async function send(){
    let response=await post()
    // The tracker that was just stopped can still be letting go.
    if(!response.ok&&!started){
      await new Promise(done=>setTimeout(done,300))
      response=await post()
    }
    const data=response.ok&&await response.json()
    if(data?.type!=='track-result')throw new Error('Tracking helper stopped')
    started=true
    if(!abort.signal.aborted)receive({data})
  }
  return {
    // Room for the picture after the four numbers that describe it.
    pixels(width,height){
      const size=16+width*height*4
      if(body.length!==size)body=new Uint8Array(size)
      return body.subarray(16)
    },
    frame(now,width,height,hands){
      new Uint32Array(body.buffer,0,4).set([width,height,hands?1:0,now])
      send().catch(()=>{if(!abort.signal.aborted)onLost()})
    },
    close(){
      abort.abort()
      fetch('/track/stop',{method:'POST',headers,keepalive:true}).catch(()=>{})
    }
  }
}
