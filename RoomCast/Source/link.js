// Same-origin, session-local transport. Only a post-animation snapshot crosses
// this boundary. Numeric IDs refer to independently authorized native
// monitor feeds. No browser surface or video frame can enter this packet.
const views=['front','face','across','keys','wide','room','orbit','head']
const widths=[1280,1920,2560,3840]
const fields=['yaw','pitch','roll','leanX','leanZ','mouth','smile','blinkL','blinkR','brow']
// Stage the next view while normal draws continue. Only numeric commands
// cross the link. The renderer gets the file from the authenticated server.
const commitRoom=-2,cancelRoom=-3,roomReady=-4,roomFailed=-5,prepareView=-10
const packetLength=94
const maxScreens=16 // The first two feed IDs are at 68/69. Any others follow the pose.
const invalid=()=>{throw Error('Invalid RoomCast scene state')}

export function encodeScene(seq,{view,width,t,dt,camera,mouse,pose,feeds,darkRoom}){
  const p=camera.position,q=camera.quaternion
  const data=[seq,views.indexOf(view),width,t,dt,p.x,p.y,p.z,q.x,q.y,q.z,q.w,
    mouse.x,mouse.z,mouse.yaw,...fields.map(k=>pose[k])]
  for(const h of [pose.leftHand,pose.rightHand]){
    if(h)data.push(h.x,h.y,h.z,h.confidence)
    else data.push(0,0,0,0)
  }
  data.push(pose.deskHands?1:0)
  for(let i=0;i<2;i++){
    const h=pose.deskHands?.[i]
    if(!h){data.push(...Array(17).fill(0));continue}
    data.push(h.x,h.y,h.z,h.pitch,h.yaw,h.roll,h.spread,h.grip,h.scroll,
      h.flex[0],h.flex[1],h.flex[2],h.flex[3],h.curl[0],h.curl[1],h.curl[2],h.curl[3])
  }
  data.push(feeds?.[0]??0,feeds?.[1]??0,darkRoom?1:0)
  // Thumb through little finger, then spread. Keep the feed IDs at 68/69.
  for(const h of [pose.leftHand,pose.rightHand]){
    if(h?.fingers && h.fingers.length!==6)invalid()
    data.push(...(h?.fingers??Array(6).fill(-1)))
  }
  for(const h of [pose.leftHand,pose.rightHand]){
    if(h?.rotation && h.rotation.length!==4)invalid()
    data.push(...(h?.rotation??[0,0,0,0]))
  }
  data.push(pose.gazeYaw??0,pose.gazePitch??0,pose.torsoYaw??pose.yaw,...(feeds?.slice(2)??[]))
  if(!data.every(Number.isFinite))invalid()
  const packet=new Float64Array(data)
  decodeScene(packet) // Check the same allowed values on each side.
  return packet
}

export function decodeScene(packet){
  if(!(packet instanceof Float64Array) || packet.length<packetLength || packet.length>packetLength+maxScreens-2 ||
     !(packet.buffer instanceof ArrayBuffer) || packet.buffer.byteLength!==packet.length*8)invalid()
  let i=0
  const read=(min,max)=>{
    const n=packet[i++]
    if(!Number.isFinite(n)||n<min||n>max)invalid()
    return n
  }
  const seq=read(1,Number.MAX_SAFE_INTEGER),view=views[read(0,views.length-1)]
  const width=read(1280,3840)
  if(!Number.isSafeInteger(seq)||!view||!widths.includes(width))invalid()
  const t=read(0,1e9),dt=read(0,.075)
  const position=[read(-100,100),read(-100,100),read(-100,100)]
  const rotation=[read(-1,1),read(-1,1),read(-1,1),read(-1,1)]
  if(Math.abs(Math.hypot(...rotation)-1)>.00001)invalid()
  const mouse={x:read(.23,.4),z:read(-.63,-.45),yaw:read(.1,.6)}
  const pose={}
  for(const k of fields.slice(0,3))pose[k]=read(-1.1,1.1)
  pose.leanX=read(-.19,.19);pose.leanZ=read(-.16,.13)
  for(const k of fields.slice(5))pose[k]=read(0,1)
  for(const k of ['leftHand','rightHand']){
    const x=read(-.62,.62),y=read(0,1.63),z=read(-.52,0),confidence=read(0,1)
    if(confidence ? (y<.8||z>-.13) : (x||y||z))invalid()
    pose[k]=confidence?{x,y,z,confidence}:null
  }
  const desk=read(0,1)
  if(desk===1){
    pose.deskHands=[0,1].map(()=>({
      x:read(-.13,.41),y:read(.81,.92),z:read(-.6,-.3),
      pitch:read(-.2,.25),yaw:read(-.6,.45),roll:read(-.16,.16),
      spread:read(0,.1),grip:read(0,1),scroll:read(0,1),
      flex:[0,1,2,3].map(()=>read(-.4,.3)),
      curl:[0,1,2,3].map(()=>read(0,.5))
    }))
  }else{
    if(desk!==0)invalid()
    for(let j=0;j<34;j++)read(0,0)
  }
  const feeds=[read(0,0xffffffff),read(0,0xffffffff)]
  const darkRoom=read(0,1)
  for(const h of [pose.leftHand,pose.rightHand]){
    if(packet[i]===-1){
      for(let j=0;j<6;j++)read(-1,-1)
    }else{
      if(!h)invalid()
      h.fingers=Array.from({length:6},()=>read(0,1))
    }
  }
  for(const h of [pose.leftHand,pose.rightHand]){
    const q=Array.from({length:4},()=>read(-1,1))
    const norm=Math.hypot(...q)
    if(norm===0)continue
    if(!h||Math.abs(norm-1)>.00001)invalid()
    h.rotation=q
  }
  pose.gazeYaw=read(-.28,.28)
  pose.gazePitch=read(-.18,.18)
  pose.torsoYaw=read(-1.1,1.1)
  while(i<packet.length)feeds.push(read(0,0xffffffff))
  const used=feeds.filter(Boolean)
  if(!Number.isInteger(darkRoom)||!feeds.every(Number.isInteger)||new Set(used).size!==used.length)invalid()
  return {seq,view,width,t,dt,position,rotation,mouse,pose,feeds,darkRoom:!!darkRoom}
}

// Zero requests the first draw, a positive sequence acknowledges a completed
// draw, and -1 ends both pages. One in flight keeps slow views from queuing.
function connection(canvas){
  let resolve,reject,closed=false,ready=false
  window.roomCastReady=new Promise((yes,no)=>{resolve=yes;reject=no})
  window.roomCastReady.catch(()=>{})
  let channel,timeout
  const arm=ms=>{clearTimeout(timeout);timeout=setTimeout(close,ms)}
  function close(){
    if(closed)return
    closed=true
    clearTimeout(timeout)
    reject(Error('RoomCast session ended before the scene was ready'))
    try{channel?.postMessage(-1)}finally{
      channel?.close()
      window.close()
    }
  }
  canvas.addEventListener('webglcontextlost',close,{once:true})
  window.addEventListener('error',close)
  window.addEventListener('unhandledrejection',close)
  window.addEventListener('pagehide',close,{once:true})
  channel=new BroadcastChannel('roomcast-scene-v1')
  channel.onmessageerror=close
  arm(25000)
  return {
    close,channel,get closed(){return closed},
    drawn(){
      if(closed)return
      arm(5000)
      if(!ready){ready=true;resolve(true)}
    }
  }
}
export function controllerLink(canvas){
  const link=connection(canvas)
  let connected=false,seq=0,busy=false,resume=null
  let prepared=null,switched=null
  link.prepare=async view=>{
    await window.roomCastReady
    await new Promise((resolve,reject)=>{
      prepared=ok=>ok?resolve():reject(Error('Shared room could not load'))
      link.channel.postMessage(prepareView-views.indexOf(view))
    })
    return {
      commit:()=>new Promise(resolve=>{
        // Keep the picker locked until the first new frame has been drawn.
        switched={seq:seq+1,resolve}
        link.channel.postMessage(commitRoom)
      }),
      dispose:()=>link.channel.postMessage(cancelRoom)
    }
  }
  link.channel.onmessage=({data})=>{
    if(prepared&&(data===roomReady||data===roomFailed)){
      prepared(data===roomReady)
      prepared=null
      return
    }
    if(data===0&&seq<=1)connected=true
    else{
      if(data!==seq||!busy)return link.close()
      busy=false
      link.drawn()
      if(switched?.seq===data){switched.resolve();switched=null}
    }
    if(!busy&&resume){
      const callback=resume
      resume=null
      callback()
    }
  }
  link.canDraw=callback=>{
    if(connected&&!busy&&!link.closed)return true
    resume=callback
    return false
  }
  link.publish=frame=>{
    if(link.closed||!connected||busy)return
    const packet=encodeScene(++seq,frame)
    busy=true
    link.channel.postMessage(packet)
  }
  return link
}
export function outputLink(canvas,renderer){
  const link=connection(canvas)
  let last=0,busy=false
  const request=()=>{
    if(last||link.closed)return
    link.channel.postMessage(0)
    setTimeout(request,350)
  }
  renderer(canvas).then(room=>{
    let pending=null,loading=false,commit=false
    link.channel.onmessage=async({data})=>{
      if(Number.isInteger(data)&&data<=prepareView&&data>prepareView-views.length){
        if(loading||pending)return link.close()
        loading=true
        try{pending=await room.prepare(views[prepareView-data])}
        catch(e){console.error(e)}
        loading=false
        if(!link.closed)link.channel.postMessage(pending?roomReady:roomFailed)
        return
      }
      if(pending&&!commit){
        if(data===commitRoom){commit=true;return}
        if(data===cancelRoom){pending.dispose();pending=null;return}
      }
      if(data===-1||busy)return link.close()
      try{
        const state=decodeScene(data)
        if(state.seq!==last+1)return link.close()
        busy=true
        last=state.seq
        // A previous draw may still have been in flight at commit time.
        if(commit){
          pending.commit()
          pending=null
          commit=false
        }
        await room.present(state)
        if(link.closed)return
        busy=false
        link.channel.postMessage(last)
        link.drawn()
      }catch{link.close()}
    }
    request()
  }).catch(link.close)
}
