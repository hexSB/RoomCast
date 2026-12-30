// Exercising the same controllers as both renderers, with no device access.
const assert=require('node:assert/strict')
const {buildSync}=require('esbuild')
const T=require('three')
const bundle=buildSync({stdin:{resolveDir:process.cwd(),contents:`
  export * from './performance'
  export * from './head-view'
  export * from './arm-motion'
  export {encodeScene,decodeScene} from './link'
`},platform:'node',format:'cjs',bundle:true,write:false})
const api={}
new Function('exports','module',bundle.outputFiles[0].text)({},api)
const {createPerformance,createDeskMotion,encodeScene,decodeScene}=api.exports
const palm={x:.28,y:1.18,z:-.29,confidence:1}
const rightHand={...palm}
const input={turn:1.6,amount:1,pose:{yaw:0,roll:0,pitch:0,rightHand},desk:{x:.5,y:.5}}
const run=createPerformance(),moves=createDeskMotion()
let t=0
function step(span=1/60,dt=1/60,waveTime=Infinity) {
  let result
  for(let i=0;i<Math.round(span/dt);i++){
    t+=dt
    const {pose,direction}=run(input,null,t,dt,waveTime)
    result={direction,...moves(pose,input.desk,dt,t)}
  }
  return result
}
for(let i=0;i<180;i++){
  input.desk={x:.5+.5*Math.sin(t*2.11),y:.5+.46*Math.cos(t*2)}
  assert.equal(step().pose.rightHand,null)
}
assert.equal(step(.26).pose.rightHand,null,'brief pause on mouse')
assert.equal(step(.6).pose.rightHand.confidence,1,'pause and raise hand')
input.pose.rightHand=null
assert.equal(step(.1).pose.rightHand.confidence,1,'short detection gap')
input.pose.rightHand=rightHand
assert.equal(step(.1).pose.rightHand.confidence,1)
input.desk={...input.desk,left:true}
const prior=step().pose.rightHand.confidence
assert(prior<1&&prior>.8,'ease out')
assert.equal(step(.19).pose.rightHand,null,'pointer wins')
assert.equal(step(.42,1/60,.37).pose.rightHand.confidence,1,'intentional wave')
input.desk={x:.5,y:.5}
rightHand.y=.93
assert.equal(step(.6).pose.rightHand,null,'wrist near keyboard')
input.desk=null
assert.equal(step(.5).pose.rightHand.confidence,1,'free camera hand')
console.log('PASS gesture hold, intentional wave, mouse and stationary hand handoff')
const difference=(a,b)=>Math.hypot(a.yaw-b.yaw,a.pitch-b.pitch,a.roll-b.roll)
const zero={yaw:0,pitch:0,roll:0}
const leftward={yaw:.38,pitch:.2,roll:-.1}
const opposite={yaw:-.38,pitch:-.2,roll:.1}
const extreme={yaw:1.1,pitch:.72,roll:.78}
function makeViewTest(options={}){
  const filter=createPerformance()
  let elapsed=0
  return (pose,dt,settings={})=>{
    elapsed+=dt
    const value=filter({amount:1,turn:1.6,...options,...settings,pose},{yaw:.55,pitch:.2,roll:.31},elapsed,dt,Infinity)
    return {...value.direction}
  }
}

for(const fps of [15,24,30,60,90,120]){
  const view=makeViewTest(),dt=1/fps
  let previous=zero,at90=0
  for(let i=1;i<=fps;i++){
    const angle=view(leftward,dt)
    assert(angle.yaw>=previous.yaw && angle.pitch>=previous.pitch)
    assert(angle.yaw<.535 && angle.pitch<.242 && angle.roll===0)
    assert(difference(angle,previous)<=2.404*dt+1e-9)
    previous=angle
    if(!at90&&angle.yaw>=.53104*.9)at90=i*dt
  }
  assert(at90>=.31&&at90<.43)
  const yaw=previous.yaw
  assert(Math.abs(yaw-.53104)<1e-6)
  for(let i=1;i<=fps;i++){
    const next=view(null,dt)
    if(i*dt<=.12)assert.deepEqual(next,previous,'short gaps hold the exact view')
    assert(next.yaw>=0&&next.yaw<=previous.yaw)
    assert(difference(next,previous)<=1.75*dt+1e-9)
    previous=next
  }
  assert(difference(previous,zero)<.001)
  console.log('Head response',fps,{at90,angle:yaw,afterLoss:previous.yaw})
}

// Each tracking sample lasts 50 ms. Subdivide the same physical interval
// into regular and uneven display frames, including two detection gaps.
function trace(steps){
  const view=makeViewTest({comfort:false})
  return Array.from({length:90},(_,i)=>{
    const pose=(i>15&&i<=17)||(i>51&&i<=61)?null:{
      yaw:.65*Math.sin(i*.25),pitch:.32*Math.cos(i*.21),roll:.19*Math.sin(i*.41)}
    let end
    for(const dt of steps)end=view(pose,dt)
    return end
  })
}
const reference=trace([.05])
for(const steps of [[.025,.025],[.012,.031,.007],Array(6).fill(1/120)]){
  const values=trace(steps)
  values.forEach((v,i)=>assert(difference(v,reference[i])<1e-8,'render cadence changed a physical turn at sample '+i))
}
console.log('PASS identical 20 Hz tracking at regular and uneven render cadences')

for(const comfort of [true,false]){
  for(const smoothing of [0,.62,1]){
    const view=makeViewTest({comfort,smoothing,turn:2.5})
    const speed=comfort?2.9-.8*smoothing:4.8-1.6*smoothing
    let last=zero
    const jump=(sign,count)=>{
      const pose={yaw:sign*extreme.yaw,pitch:sign*extreme.pitch,roll:sign*extreme.roll}
      for(let i=0;i<count;i++){
        const dt=[1/15,1/60,.016,.021,.075,1/120][i%6]
        const next=view(pose,dt)
        assert(difference(last,next)<=speed*dt+1e-9,'combined angular speed limit')
        for(const axis in next)assert(sign*(next[axis]-last[axis])>=-1e-12,'direction reversal')
        assert(Math.abs(next.yaw)<=1.32&&next.pitch>=-.68&&next.pitch<=1.04)
        assert(comfort?next.roll===0:Math.abs(next.roll)<=.14)
        last=next
      }
    }
    jump(1,5);jump(-1,4);jump(1,70)
    assert(last.yaw>1&&last.pitch>.9&&(comfort||last.roll>.10))
    jump(-1,90)
    assert(last.yaw< -1&&last.pitch< -.6&&(comfort||last.roll< -.10))
    for(let i=0;i<150;i++){
      const next=view(zero,1/60)
      assert(difference(last,next)<=1.75/60+1e-9)
      for(const axis in next)assert(next[axis]<=0&&next[axis]>=last[axis],'recenter overshoot')
      last=next
    }
    assert(difference(last,zero)<1e-6)
  }
}
console.log('PASS sudden turns, reversals, combined speed bounds, level horizon, roll option and recenter')

const noise=makeViewTest()
for(let i=0;i<300;i++)assert.deepEqual(noise({yaw:i%2?.005:-.005,pitch:.006*Math.sin(i),roll:.06},1/60),zero)
function jitter(smoothing){
  const view=makeViewTest({smoothing}),angles=[]
  for(let frame=0;frame<480;frame++){
    const yaw=.30+.023*Math.sin(Math.floor(frame/4)*1.33)
    const value=view({yaw},1/120).yaw
    if(frame>=120)angles.push(value)
  }
  const mean=angles.reduce((a,b)=>a+b)/angles.length
  return Math.sqrt(angles.reduce((sum,x)=>sum+(x-mean)**2,0)/angles.length)
}
const fast=jitter(0),normal=jitter(.62),soft=jitter(1)
assert(soft<normal&&normal<fast*.5)
console.log('PASS stationary jitter suppression, yaw standard deviation in radians',{fast,normal,soft})

const hold=createPerformance()
let time=0
const frame=(pose,holdView=false)=>{
  time+=1/60
  return hold({amount:1,turn:1.6,pose,holdView},null,time,1/60,Infinity)
}
let captured
for(let i=0;i<10;i++)captured={...frame(leftward).direction}
assert(captured.yaw>.1&&captured.yaw<.5,'hold during a moving turn')
for(let i=0;i<180;i++){
  const current=frame(i<50?null:opposite,true)
  assert.deepEqual(current.direction,captured,'held camera drift')
  if(i===179)assert(current.pose.yaw<-.36,'avatar must keep tracking during POV hold')
}
let released={...frame(opposite).direction}
assert(released.yaw<captured.yaw&&difference(released,captured)<.002,'ease into release')
for(let i=0;i<70;i++){
  const next={...frame(opposite).direction}
  assert(next.yaw<=released.yaw&&next.pitch<=released.pitch)
  released=next
}
assert(released.yaw<-.53)
console.log('PASS exact hold through loss and avatar movement, gradual release to the latest pose')
const {seat,lookFromDesk}=api.exports
// The supplied photo was matched at 43.5°. The app's lens is tighter.
const camera=new T.PerspectiveCamera(43.5,16/9,.025,60)
camera.position.set(seat.pos[0],seat.pos[2],-seat.pos[1])
lookFromDesk(camera,zero)
camera.updateMatrixWorld()
const screenCorners=[]
for(const h of [.167,-.175])for(const dx of [-.2985,.2985]){
  const angle=4*Math.PI/180
  const p=new T.Vector3(-.065+dx*Math.cos(angle),1.073+h,-.803-dx*Math.sin(angle)).project(camera)
  screenCorners.push([(p.x+1)/2,(1-p.y)/2])
}
// Compare the four bezel corners to the center 16:9 crop of the supplied photo.
const bezelPhoto=[[423,344],[1650,361],[470,1035],[1564,1014]]
for(const [i,[x,y]] of screenCorners.entries()){
  assert(Math.abs(x-bezelPhoto[i][0]/2000)<.04)
  assert(Math.abs(y-(bezelPhoto[i][1]-188.5)/1125)<.05)
}
console.log('PASS seated center monitor framing, normalized corners',screenCorners)
const gesture=createPerformance()
function track(fingers){
  return gesture({amount:1,turn:1,pose:{rightHand:{...palm,fingers}}},null,1,1/60,Infinity).pose.rightHand
}
track([0,0,0,0,0,0])
const point=[1,0,1,1,1,.5]
const moved=track(point)
assert(moved.fingers[2]===moved.fingers[3] && moved.fingers[3]===moved.fingers[4],'fingers follow together')
assert(moved.fingers[2]>0 && moved.fingers[2]<1)
assert.equal(moved.fingers[1],0)
for(let i=0;i<15;i++)track(point)
assert(track(point).fingers[2]>.96)
// A held camera sample per 1/30 s, drawn at any rate. The result is the right hand after each draw.
function follow(samples,draws=2,desk=()=>null){
  const filter=createPerformance(),path=[]
  samples.forEach((rightHand,i)=>{
    for(let j=1;j<=draws;j++){
      const t=i/30+j/draws/30
      path.push(filter({amount:1,turn:1,pose:{rightHand},desk:desk(t)},null,t,1/draws/30,Infinity).pose.rightHand)
    }
  })
  return path
}
const at=(count,x)=>Array.from({length:count},(_,i)=>({...palm,x:x(i/30,i)}))
const scatter=[.7,-1.3,.2,1.6,-.4,-.9,1.1,-1.5,.5,0]
const deviation=values=>Math.sqrt(values.reduce((sum,v)=>sum+v*v,0)/values.length)
const still=deviation(follow(at(150,(_,i)=>.3+.002*scatter[i%10])).slice(60).map(h=>h.x-.3))
assert(still<.0008,'landmark noise '+still)
const swing=t=>.3+.12*Math.sin(4*Math.PI*t)
const late=lag=>deviation(follow(at(150,swing)).slice(60).map((h,i)=>h.x-swing((i+60)/60-lag)))
assert(late(.05)<late(.07)&&late(.03)<.012,'a 2 Hz wave trails by well under 70 ms')
const stopped=follow(at(60,t=>Math.min(.5,.1+1.5*t))).map(h=>h.x)
assert(stopped.every((x,i)=>x<=.5+1e-12&&(!i||x>=stopped[i-1]-1e-12)),'overshoot')
assert(stopped[43]>.495&&stopped[24]<.5)
const jump=follow(at(30,(_,i)=>i<10?-.3:.3)).map(h=>h.x)
assert(Math.max(...jump.slice(1).map((x,i)=>x-jump[i]))<.6*.4,'a jump is spread over frames')
for(const draws of [1,4]){
  const ends=(path,n)=>path.filter((_,i)=>i%n===n-1).map(h=>h.x)
  const a=ends(follow(at(90,swing),2),2),b=ends(follow(at(90,swing),draws),draws)
  assert(Math.max(...a.map((x,i)=>Math.abs(x-b[i])))<.012,'render cadence')
}
// Chest height gestures count beside an idle mouse, resting hands do not.
const busy=t=>({x:.5+(t<2?.2*Math.sin(5*t):0),y:.5})
const seen=(rest,y)=>follow(Array.from({length:150},(_,i)=>{
  const height=i<75?rest:y
  return height&&{...palm,y:height+.012*Math.sin(i*.4)}
}),2,busy).map(h=>h?.confidence??0)
for(const [rest,y] of [[null,1],[.93,1.02],[.97,1.05]]){
  const weights=seen(rest,y)
  assert(weights.slice(0,150).every(w=>!w)&&weights.slice(180).every(w=>w===1),JSON.stringify([rest,y]))
}
assert(seen(.97,.97).every(w=>!w)&&seen(.93,.94).every(w=>!w),'resting hand')
// Motion blur can hide a hand for a quarter of a second.
const blurred=follow(Array.from({length:60},(_,i)=>i>=30&&i<38?null:palm))
assert(blurred.slice(40).every(h=>h.confidence===1))
assert.equal(follow([palm,...Array(25).fill(null)]).at(-1),null)
console.log('PASS hand noise, lag, stop, cadence, chest gestures and dropouts',{still,late:late(.035)})
// Spin through both quaternion hemispheres with stationary wrists.
const spin=createPerformance()
let priorWrist
for(let i=0;i<=240;i++){
  const a=i*Math.PI/120
  const axes={back:[0,-1,0],across:[Math.cos(a),0,-Math.sin(a)]}
  const {pose}=spin({turn:1,amount:1,pose:{rightHand:{...palm,axes},
    leftHand:{...palm,axes:{...axes,across:axes.across.map(n=>-n)}}}},null,i/60,1/60,Infinity)
  const q=new T.Quaternion().fromArray(pose.rightHand.rotation)
  assert(q.angleTo(new T.Quaternion().fromArray(pose.leftHand.rotation))<1e-6)
  if(priorWrist)assert(q.angleTo(priorWrist)<.03)
  const normal=new T.Vector3(0,-1,0).applyQuaternion(q)
  assert(normal.distanceTo(new T.Vector3(-Math.sin(a),0,-Math.cos(a)))<.09)
  priorWrist=q
}
console.log('PASS two independent palm frames across 360 degrees')
// The preview owns idle animation, so a skipped output frame cannot reroll it.
const sample=createPerformance(()=>.5)
const idle=t=>({...sample({amount:1,turn:1},null,t,1/60,Infinity).pose})
const closing=idle(3.53)
assert(closing.blinkL>closing.blinkR)
assert.equal(idle(3.58).blinkL,1)
assert(idle(3.8).blinkL<.05)
const live={amount:1,turn:1,pose:{yaw:1,gazeYaw:-.22,gazePitch:.15}}
const first=sample(live,null,3.9,1/60,Infinity).pose
assert(first.torsoYaw>0 && first.torsoYaw<first.yaw)
let settled
for(let i=0;i<90;i++)settled=sample(live,null,4+i/60,1/60,Infinity).pose
assert(settled.gazeYaw<-.2 && settled.gazePitch>.13 && settled.torsoYaw>.99)
assert.equal(settled.blinkL,0)
live.pose={blinkL:1,blinkR:1}
const closed=sample(live,null,6,1/60,Infinity).pose
assert(closed.gazeYaw<-.2,'closed eyes hold their previous direction')
const frames=10000
for(let i=0;i<frames;i++){
  const dt=[1/24,1/60,.016,.021,.075,1/30][i%6]
  const turn=2.5*Math.sin(t*3.7)
  input.turn=2.5
  input.pose={yaw:turn,pitch:.72*Math.cos(t*3.9),roll:Math.sin(t*1.5),leanX:.19*Math.sin(t),leanZ:.23*Math.cos(t),
    leftHand:i%124<78?{...palm,x:-.35,axes:{back:[0,-1,0],across:[-1,0,0]},fingers:point}:null,rightHand:i%150<125?{...palm,fingers:[0,0,0,1,1,1]}:null}
  input.desk=i%105<95?{x:.5+.5*Math.sin(t*5.3),y:.5+.5*Math.cos(t*7.3),scroll:i%72<6?1:0,
    typing:i%101<15?1:0,left:i%70<12,right:i%240<50}:null
  const {direction,pose,mouse}=step(dt,dt,i%145<40?i%145/30:Infinity)
  lookFromDesk(camera,direction)
  const packet=encodeScene(i+1,{view:'head',width:1920,t,dt,camera,pose,mouse,darkRoom:i%2===1})
  const frame=decodeScene(packet)
  assert.equal(frame.darkRoom,i%2===1)
  assert.equal(frame.view,'head')
  assert.deepEqual(frame.rotation,camera.quaternion.toArray())
  assert.deepEqual(frame.mouse,mouse)
  assert.deepEqual(frame.pose.deskHands,pose.deskHands)
  for(const k of ['gazeYaw','gazePitch','torsoYaw'])assert.equal(frame.pose[k],pose[k])
  assert.deepEqual(frame.pose.leftHand,pose.leftHand)
  assert.deepEqual(frame.pose.rightHand,pose.rightHand)
  if(i===0){
    assert.equal(packet.length,94)
    for(const [i,max] of [[91,.28],[92,.18],[93,1.1]]){
      const bad=packet.slice()
      bad[i]=max+.001
      assert.throws(()=>decodeScene(bad))
    }
    const badRotation=packet.slice()
    badRotation.set([.2,0,0,0],87)
    assert.throws(()=>decodeScene(badRotation))
    for(const bad of [-.1,1.01,2]){
      const invalid=packet.slice()
      invalid[73]=bad
      assert.throws(()=>decodeScene(invalid))
    }
    const fractional=packet.slice();fractional[70]=.5
    assert.throws(()=>decodeScene(fractional))
    assert.deepEqual(frame.feeds,[0,0])
    const send=feeds=>decodeScene(encodeScene(1,{view:'head',width:1920,t,dt,camera,pose,mouse,feeds})).feeds
    assert.deepEqual(send([7]),[7,0])
    assert.deepEqual(send([7,0,9]),[7,0,9])
    assert.deepEqual(send(Array.from({length:16},(_,i)=>i+1)).length,16)
    for(const bad of [[7,0,7],[1,2,1.5],Array.from({length:17},(_,i)=>i+1)])assert.throws(()=>send(bad))
    for(const [left,right] of [[1.5,2],[-1,0],[3,0x100000000],[55,55]]){
      const invalid=packet.slice()
      invalid.set([left,right],68)
      assert.throws(()=>decodeScene(invalid))
    }
    for(let j=0;j<packet.length;j++){
      const invalid=packet.slice();invalid[j]=NaN
      assert.throws(()=>decodeScene(invalid))
    }
    for(const view of [-1,7.5,8,9,Number.MAX_SAFE_INTEGER]){
      const invalid=packet.slice();invalid[1]=view
      assert.throws(()=>decodeScene(invalid))
    }
  }
}
console.log('PASS',frames,'motion frames + numeric-only snapshot checks')
