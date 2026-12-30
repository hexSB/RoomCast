import {Matrix4,Quaternion,Vector3} from 'three'

// The inference worker and the pointer reader run independently of the renderer.
// Model each degree of freedom as two cascaded low-pass filters, integrated
// exactly over a frame. The second stage keeps its velocity between samples.
const clamp=(v,lo,hi)=>Math.min(hi,Math.max(lo,v))
const rest={yaw:0,pitch:0,roll:0,leanX:0,leanZ:0,mouth:0,smile:.19,blinkL:0,blinkR:0,brow:0}
const axes=['x','y','z']
const angles=['yaw','pitch','roll']
function follow(value=0) {
  let target=value,lead=value
  return (sample,dt,rate,noise=0)=>{
    // Ignore sub-pixel landmark noise while stationary. Let actual movement
    // through without quantizing the angles into fixed-size steps.
    target=clamp(target,sample-noise,sample+noise)
    const a=rate*dt,decay=Math.exp(-a)
    value=target+((value-target)+(lead-target)*a)*decay
    lead=target+(lead-target)*decay
    return value
  }
}

function makeView(){
  const center=()=>({yaw:0,pitch:0,roll:0})
  const target=center(),ramp=center(),lead=center(),view=center()
  const distance=(a,b)=>Math.hypot(a.yaw-b.yaw,a.pitch-b.pitch,a.roll-b.roll)
  let missing=0

  // Keep both filter stages between the current angle and the target, even
  // if a sample abruptly changes direction or the user changes smoothing.
  function constrain(point,base,maxGap){
    for(const k of angles)point[k]=clamp(point[k],Math.min(base[k],target[k]),Math.max(base[k],target[k]))
    const gap=distance(point,base)
    if(gap>maxGap)for(const k of angles)point[k]=base[k]+(point[k]-base[k])*maxGap/gap
  }

  return (input,dt)=>{
    const {pose,turn=1.6,comfort=true,holdView=false}=input
    const smoothing=clamp(input.smoothing??.62,0,1)
    if(holdView||!pose){
      if(holdView||!missing){
        Object.assign(ramp,view)
        Object.assign(lead,view)
      }
      if(holdView){missing=0;return view}
      missing+=dt
      dt=Math.min(dt,missing-.12)
    }else missing=0
    if(dt<=0)return view

    // A tighter field of view magnifies tiny changes in the estimated angles.
    // Allow a little more stationary noise in comfort mode before following.
    const noise=.005+(comfort ? .018 : .012)*smoothing
    for(const k of angles){
      const gain=k==='roll' ? (comfort ? 0 : .38) : turn*(comfort ? .9 : 1)*(k==='pitch' ? .88 : 1)
      const a=(pose?.[k]??0)*gain
      const limit=k==='yaw' ? (comfort ? 1.17 : 1.32) : k==='roll' ? .14 : a<0 ? .68 : 1.04
      const edge=Math.abs(a)/limit
      const sample=edge<.58?a:Math.sign(a)*limit*(.58+.42*Math.tanh((edge-.58)/.42))
      target[k]=Math.abs(sample)<=noise?0:clamp(target[k],sample-noise,sample+noise)
    }

    // Slew the input along the combined turn vector, then smooth twice.
    // Integrate the linear ramp and any remaining stationary time exactly.
    // The shared speed budget also bounds a simultaneous diagonal turn.
    const returning=!target.yaw&&!target.pitch&&!target.roll
    const rate=Math.min(returning?14:Infinity,45*Math.exp(-1.28*smoothing))
    const speed=returning?1.75:comfort?2.9-.8*smoothing:4.8-1.6*smoothing
    constrain(lead,view,speed/rate)
    constrain(ramp,lead,speed/rate)
    const travel=distance(target,ramp)/speed
    const a=rate*Math.min(dt,travel),b=rate*Math.max(0,dt-travel)
    const run=Math.exp(-a),settle=Math.exp(-b)
    for(const k of angles){
      const start=ramp[k],prev=view[k]
      const slope=travel?(target[k]-start)/(rate*travel):0
      const end=dt>=travel?target[k]:start+a*slope
      const delta=lead[k]-start+slope
      const first=-slope+delta*run
      const second=-2*slope+(prev-start+2*slope+a*delta)*run
      ramp[k]=end
      lead[k]=end+first*settle
      view[k]=clamp(end+(second+b*first)*settle,Math.min(prev,target[k]),Math.max(prev,target[k]))
    }
    return view
  }
}

// Landmark noise is small and gestures are large, so catch up faster the
// further behind. This is the exact step of e'=-(4+gain*|e|)*e with a speed
// limit. A short second stage hides the steps between camera frames.
const catchUp=(gap,gain,dt)=>{
  const still=1-Math.exp(-4*dt)
  return Math.min(1-(1-still)/(1+gain*gap*still/4),1-Math.exp(-45*dt))
}
function steady(value,gain){
  let lead=value
  return (sample,dt)=>{
    lead+=(sample-lead)*catchUp(Math.abs(sample-lead),gain,dt)
    return value+=(lead-value)*(1-Math.exp(-60*dt))
  }
}

// In the rig the fingers extend down local -Z, the palm faces -Y and
// the index-to-little axis reverses between hands. Use the assigned side,
// not a transient label from the detector, even when the hands cross.
function makeHand(side){
  const x=new Vector3(),y=new Vector3(),z=new Vector3(),basis=new Matrix4()
  const rotation=new Quaternion(),target=new Quaternion()
  let oriented=false
  let last=null,lift=0,weight=0,missing=0,coordinates,digits,raised=false,home=.9
  return (hand,desk,working,wave,dt)=>{
    if(hand&&hand.confidence>=.45){
      missing=0
      // A wrist resting near the bottom of the webcam image must not lift
      // the avatar's hand off the mouse. Learn where it sits while working,
      // slowly because activity is held on for a moment after the hand leaves.
      if(working)home+=(Math.min(hand.y,.985)-home)*(1-Math.exp(-1.5*dt))
      if(!desk){raised=true;lift=0}
      else if(working||hand.y<home+.02){raised=false;lift=0}
      else if(hand.y>home+.05){
        lift+=dt
        if(lift>=.085)raised=true
      }else lift=0
    }else{
      hand=null
      missing+=dt
      lift=0
      if(missing>.3)raised=false
    }
    if(working)raised=false
    const goal=wave||(raised&&hand)
    if(goal){
      if(!last)coordinates=axes.map(k=>steady(goal[k],1200))
      last=goal
    }
    if(!last)return null
    const active=!!wave||raised
    weight=clamp(weight+dt*(active?1/.23:-1/(working ? .17 : .25)),0,1)
    if(!weight){last=null;digits=null;oriented=false;return null}
    const out={confidence:weight*weight*(3-2*weight)}
    for(const [i,k] of axes.entries())out[k]=coordinates[i](last[k],dt)
    if(last.axes){
      x.fromArray(last.axes.across).multiplyScalar(side)
      z.fromArray(last.axes.back)
      y.crossVectors(z,x).normalize()
      x.crossVectors(y,z).normalize()
      target.setFromRotationMatrix(basis.makeBasis(x,y,z)).normalize()
      if(!oriented)rotation.copy(target)
      else rotation.slerp(target,catchUp(rotation.angleTo(target),200,dt))
      oriented=true
    }else if(wave)oriented=false
    if(oriented)out.rotation=rotation.toArray()
    if(last.fingers){
      digits??=last.fingers.map(v=>steady(v,250))
      out.fingers=digits.map((filter,i)=>clamp(filter(last.fingers[i],dt),0,1))
    }else digits=null
    return out
  }
}

// Resolve spontaneous motion once in the studio, before publishing a frame.
const blink=age=>clamp(Math.min(age/.068,(.215-age)/.122),0,1)
function expression(random){
  let blinkAt=2+random()*3, glanceAt=0, x=0, y=0
  const horizontal=follow(),vertical=follow()
  return (pose,tracked,t,dt)=>{
    if(!tracked && t>=glanceAt){
      glanceAt=t+.55+random()*2
      x=(random()-.5)*.095
      y=(random()-.5)*.048
    }
    if(tracked && tracked.gazeYaw!==undefined){
      glanceAt=t
      x=tracked.gazeYaw
      y=tracked.gazePitch??0
    }
    pose.gazeYaw=horizontal(x,dt,58,.006)
    pose.gazePitch=vertical(y,dt,58,.005)
    if(tracked){
      blinkAt=t+2.8
      return
    }
    // Close quickly, reopen more slowly, with a slight offset between lids.
    const age=t-blinkAt
    const squint=.065*pose.smile
    pose.blinkL=Math.max(pose.blinkL,blink(age),squint)
    pose.blinkR=Math.max(pose.blinkR,blink(age-.012),.72*squint)
    pose.brow=clamp(pose.brow+.045*Math.max(0,Math.sin(t*1.37))**8,0,1)
    if(age>.23)blinkAt=t+2.1+random()*3.7
  }
}

export function createPerformance(random=Math.random){
  const pose={...rest}
  const animate=expression(random)
  const torso=follow()
  const smooth=Object.fromEntries(Object.entries(rest).map(([k,v])=>[k,follow(v)]))
  const left=makeHand(-1),right=makeHand(1)
  const view=makeView()
  let previous=null,mouseUntil=-1,keysUntil=-1
  return function sample(input,demo,t,dt,waveTime){
    const source=input.pose||demo||rest
    for(const k of angles){
      const angle=source[k]??0
      const turn=input.pose?angle*input.amount:angle
      pose[k]=smooth[k](clamp(turn,-1.09,1.09),dt,source===rest?13:27,input.pose ? .003 : 0)
    }
    for(const k of ['leanX','leanZ']){
      const lean=(source[k]??0)*(input.pose?input.amount:1)
      pose[k]=smooth[k](k==='leanX'?clamp(lean,-.18,.18):clamp(lean,-.153,.121),dt,17,input.pose ? .0015 : 0)
    }
    for(const k of ['mouth','blinkL','blinkR','brow','smile']){
      const fast=k==='mouth'||k.startsWith('blink')
      pose[k]=clamp(smooth[k](source[k]??rest[k],dt,fast?55:24),0,1)
    }
    animate(pose,input.pose,t,dt)
    pose.torsoYaw=torso(pose.yaw,dt,17)
    const direction=view(input,dt)
    const desk=input.desk
    if(!desk)mouseUntil=keysUntil=-1
    else{
      if(!previous || Math.hypot(desk.x-previous.x,desk.y-previous.y)>.00035 ||
        desk.left||desk.right||desk.scroll>.03)mouseUntil=t+.32
      if(desk.typing>.05)keysUntil=t+.42
    }
    previous=desk
    const wave=waveTime>=0&&waveTime<1.6?{
      x:.404+.075*Math.sin(12*waveTime),y:1.244+.037*Math.cos(12*waveTime),z:-.253
    }:null
    pose.leftHand=left(source.leftHand,desk,t<keysUntil,false,dt)
    pose.rightHand=right(source.rightHand,desk,t<mouseUntil||t<keysUntil,wave,dt)
    if(wave)pose.smile=Math.max(pose.smile,.7*(pose.rightHand?.confidence??0))
    return {pose,direction}
  }
}
