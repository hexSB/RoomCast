const assert=require('node:assert/strict'), esbuild=require('esbuild'), T=require('three'), fs=require('node:fs')
esbuild.buildSync({stdin:{contents:"export * from './avatar'; export * from './arm-motion';",resolveDir:process.cwd()},format:'cjs',bundle:true,outfile:'avatar-tests/arm.cjs'})
const {createAvatar,createDeskMotion}=require('./arm.cjs')
const a=createAvatar(),run=createDeskMotion()
let t=0,dt=1/60,frames=0
function play(sample,count,pose={}){
  let r
  for(let i=0;i<count;i++){
    r=run(pose,sample,dt,t)
    a.update(r.pose,t,dt);a.root.updateMatrixWorld()
    t+=dt;frames++
  }
  return r
}
const hands=['Left palm','Right palm'].map(n=>a.root.getObjectByName(n))
const fingers=hands.map(p=>p.children.filter(o=>o.isGroup))
const tip=(side,i)=>new T.Box3().setFromObject(fingers[side][i],true).min.y
const signature=()=>{const v=[];a.root.traverse(o=>{if(o.isMesh)v.push(o.geometry.attributes.position.count)});return v}
const base=signature()
assert.equal(base.length,60)
assert.equal(base.reduce((a,b)=>a+b,0),fs.readFileSync('readouts/bake.bin').readUInt32LE(0))
const center=play({},16)
assert.equal(center.mouse.x,.28)
assert.equal(center.mouse.z,-.49)
const idle=[tip(1,0),tip(1,1)]
play({left:true},8)
const clickL=[tip(1,0),tip(1,1)]
assert(clickL[0]<idle[0]-.003 && clickL[0]<clickL[1]-.0015)
play({},21)
play({right:true},8)
const clickR=[tip(1,0),tip(1,1)]
assert(clickR[1]<idle[1]-.003 && clickR[1]<clickR[0]-.0015)
play({scroll:1},18)
assert(tip(1,0)>.813)
play({},22)
let closest=1,desk=1
let xs=[],zs=[]
for(let i=0;i<=4;i++)for(let j=0;j<=4;j++){
  const {mouse,pose}=play({x:i/4,y:j/4},15)
  xs.push(mouse.x);zs.push(mouse.z)
  const target=pose.deskHands[1]
  assert(hands[1].position.distanceTo(target)<.0001)
  for(const mesh of a.root.children.filter(o=>o.isMesh)){
    const p=mesh.geometry.attributes.position
    for(let i=0;i<p.count;i++){
      if(p.getY(i)>.851)closest=Math.min(closest,Math.hypot(p.getX(i)-.38,p.getZ(i)+.356))
      if(p.getZ(i)<-.3)desk=Math.min(desk,p.getY(i))
    }
  }
  // Conservative rounded outline of black mouse on magenta pad.
  for(let k=0;k<64;k++){
    const a=2*Math.PI*k/64
    const u=.031*Math.cos(a),v=.031*Math.sin(a)+Math.sign(Math.sin(a))*.024
    const c=Math.cos(mouse.yaw),s=Math.sin(mouse.yaw)
    const dx=mouse.x+c*u+s*v-.462,dz=mouse.z-s*u+c*v+.543
    const ca=Math.cos(-22*Math.PI/180),sa=Math.sin(-22*Math.PI/180)
    assert(Math.abs(dx*ca-dz*sa)<.234 && Math.abs(dx*sa+dz*ca)<.19,JSON.stringify({i,j,mouse,dx,dz}))
  }
}
assert(closest>.055);assert(desk>.769)
assert(Math.max(...xs)-Math.min(...xs)>.12)
assert(Math.max(...zs)-Math.min(...zs)>.12)
play({},15)
let lift=0,minY=[1,1],maxY=[0,0]
for(let i=0;i<147;i++){
  play({typing:1},1)
  lift=Math.max(lift,hands[1].position.y)
  if(i<15)continue
  for(let h=0;h<2;h++){
    const v=tip(h,0)
    minY[h]=Math.min(minY[h],v)
    maxY[h]=Math.max(maxY[h],v)
  }
}
assert(lift>.875)
assert(hands[1].position.x<.08)
for(let i=0;i<2;i++){
  assert(minY[i]>.79 && minY[i]<.795)
  assert(maxY[i]-minY[i]>.012)
}
play({},55)
assert(hands[1].position.x>.27)
const hand={x:.407,y:1.23,z:-.25,confidence:1}
const wave=play({x:0,y:0},18,{rightHand:hand})
assert(hands[1].position.distanceTo(hand)<.001)
// A tracked hand in front of the chest shows its own curl and wrist in full.
const turned=new T.Quaternion().setFromEuler(new T.Euler(1.4,.9,.3,'YXZ'))
const chest=(y,curl)=>{
  play(null,1,{rightHand:{x:.25,y,z:-.25,confidence:1,rotation:turned.toArray(),fingers:Array(6).fill(curl)}})
  return fingers[1].slice(0,4).map(f=>f.rotation.x)
}
for(const curl of [0,.5,1]){
  const high=chest(1.25,curl),low=chest(.96,curl)
  assert(low.every((x,i)=>Math.abs(x-high[i])<1e-9)&&hands[1].quaternion.angleTo(turned)<1e-6)
}
// The microphone detour must not swallow the space beyond it.
let across=0
for(let x=.2;x<.601;x+=.02){
  play(null,1,{rightHand:{x,y:1,z:-.35,confidence:1}})
  assert(hands[1].position.x>across)
  across=hands[1].position.x
}
assert(across>.58)
const clean={mouth:.33}
assert.equal(play(null,1,clean).pose,clean)
assert.deepEqual(signature(),base)
console.log({frames,meshes:base.length,vertices:base.reduce((a,b)=>a+b,0),idle,clickL,clickR,closest,desk,minY,maxY,lift,range:[Math.min(...xs),Math.max(...xs),Math.min(...zs),Math.max(...zs)]})
// Compare short typing pulses sampled at the three preview rates.
for(const fps of [24,30,60]){
  dt=1/fps
  play(null,1)
  let minX=Infinity,highest=-Infinity,contact=1
  for(let i=0;i<fps*2;i++){
    const time=i/fps
    const typing=time<.88?Math.max(0,1-(time%.132)/.175):0
    play({typing},1)
    minX=Math.min(minX,hands[1].position.x)
    highest=Math.max(highest,hands[1].position.y)
    contact=Math.min(contact,...fingers[1].map((_,k)=>tip(1,k)))
  }
  assert(minX<.08 && highest>.875 && contact<.796 && hands[1].position.x>.27)
  console.log(fps+' fps pulses passed', {minX,highest,contact})
}
