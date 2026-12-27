const fs=require('node:fs/promises')
const path=require('node:path')

// Runs entirely in the fixture page. Only the existing video track crosses
// the peer pair. Keep the original track, its constraints and its hint intact.
async function measure(maxBitrate,maxFramerate){
  const source=window.track
  if(source?.kind!=='video'||source.readyState!=='live')throw Error('Expected a live fixture video track')
  const tx=new RTCPeerConnection({iceServers:[]}),rx=new RTCPeerConnection({iceServers:[]})
  const video=document.createElement('video')
  video.muted=true
  const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms))
  async function signal(from,to){
    await from.setLocalDescription()
    // Bundle the host candidates in SDP so none arrive before the description.
    if(from.iceGatheringState!=='complete')await new Promise(resolve=>{
      from.onicegatheringstatechange=()=>{if(from.iceGatheringState==='complete')resolve()}
    })
    await to.setRemoteDescription(from.localDescription)
  }
  async function read(){
    const [out,input]=await Promise.all([tx.getStats(),rx.getStats()])
    const sent=[...out.values()].find(s=>s.type==='outbound-rtp'&&s.kind==='video')
    const received=[...input.values()].find(s=>s.type==='inbound-rtp'&&s.kind==='video')
    if(!sent||!received?.framesDecoded)throw Error('No decoded fixture video')
    return {sent,received,codec:out.get(sent.codecId)?.mimeType}
  }
  async function run(){
    tx.addTransceiver(source,{direction:'sendonly',sendEncodings:[{maxBitrate,maxFramerate}]})
    await signal(tx,rx)
    await signal(rx,tx)
    video.srcObject=new MediaStream([rx.getReceivers()[0].track])
    await video.play()
    await pause(1800)
    const start=await read()
    await pause(3300)
    const {sent,received,codec}=await read()
    const ms=sent.timestamp-start.sent.timestamp,decodeMs=received.timestamp-start.received.timestamp
    if(!(ms>0&&decodeMs>0))throw Error('Missing WebRTC measurement interval')
    const fps=(frames,duration)=>Math.round(frames*10000/duration)/10
    const {width,height,frameRate,displaySurface}=source.getSettings()
    const canvas=document.createElement('canvas')
    canvas.width=video.videoWidth
    canvas.height=video.videoHeight
    canvas.getContext('2d').drawImage(video,0,0)
    const stats={
      maxBitrate,maxFramerate,contentHint:source.contentHint,track:{width,height,frameRate,displaySurface},
      codec,sampleMs:Math.round(ms),
      send:{
        width:sent.frameWidth,height:sent.frameHeight,
        fps:fps(sent.framesSent-start.sent.framesSent,ms),
        bitrate:Math.round(8000*(sent.bytesSent-start.sent.bytesSent)/ms),
        qualityLimitationReason:sent.qualityLimitationReason,
        qualityLimitationResolutionChanges:sent.qualityLimitationResolutionChanges
      },
      receive:{
        width:canvas.width,height:canvas.height,
        fps:fps(received.framesDecoded-start.received.framesDecoded,decodeMs),
        framesDropped:received.framesDropped-start.received.framesDropped
      }
    }
    return {stats,png:canvas.toDataURL('image/png').split(',')[1]}
  }
  let timer
  try{
    const deadline=new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Local WebRTC probe timed out')),8500)})
    return await Promise.race([run(),deadline])
  }finally{
    clearTimeout(timer)
    video.pause()
    video.srcObject=null
    tx.close()
    rx.close()
  }
}

module.exports=async function({go,dir,name,bitrate,fps}){
  if(!Number.isSafeInteger(bitrate)||bitrate<=0||!Number.isFinite(fps)||fps<=0)throw Error('Invalid video limits')
  if(!name||path.basename(name)!==name)throw Error('Expected a filename without a directory')
  const {stats,png}=await go(`(${measure})(${bitrate},${fps})`)
  await fs.mkdir(dir,{recursive:true})
  await fs.writeFile(path.join(dir,name+'.png'),Buffer.from(png,'base64'))
  await fs.writeFile(path.join(dir,name+'.json'),JSON.stringify(stats,null,2)+'\n')
  return stats
}
