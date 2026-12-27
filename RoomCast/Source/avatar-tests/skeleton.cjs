// Synthetic frame tests for the coupled rig. No devices or app process.
const esbuild=require('esbuild'), T=require('three'), assert=require('node:assert/strict'),crypto=require('node:crypto')
esbuild.buildSync({stdin:{contents:"export * from './avatar'; export * from './arm-motion';",resolveDir:process.cwd()},format:'cjs',bundle:true,outfile:'avatar-tests/arm.cjs'})
const {createAvatar,createDeskMotion}=require('./arm.cjs')
const main=createAvatar(),replica=createAvatar()
const palms=['Left palm','Right palm'].map(n=>main.root.getObjectByName(n))
const head=main.root.getObjectByName('Head')
const q=new T.Quaternion(),v=new T.Vector3()
const {sin,cos,hypot,min,max,abs}=Math
function digest(avatar,all=false){
  const sum=crypto.createHash('sha256')
  avatar.root.traverse(o=>{
    if(!o.isMesh)return
    const g=o.geometry
    sum.update(o.parent.name).update(String(g.attributes.position.count)).update(g.index.array)
    if(all){
      sum.update(new Float64Array(o.matrixWorld.elements))
      for(const name of ['position','normal']){
        assert(g.attributes[name].array.every(Number.isFinite))
        sum.update(g.attributes[name].array)
      }
    }
  })
  return sum.digest('hex')
}
// Pre-articulation mesh traversal, parents, vertex counts and indices.
assert.equal(digest(main),'5966cbb444e2ec88e7de72e0303f58dd9c0992165568d6d950464acb0d923a30')
function settled(x,y){
  const motion=createDeskMotion()
  let r
  for(let i=0;i<=22;i++)r=motion({},{x,y},1/30,i/30)
  return r
}
const axes=[]
for(const horizontal of [true,false]){
  for(const fixed of [0,.2,.5,.8,1]){
    const path=[]
    for(let i=0;i<=50;i++){
      const a=i/50,r=horizontal?settled(a,fixed):settled(fixed,a)
      path.push([r.mouse,r.pose.deskHands[1]])
    }
    const axis=horizontal?'x':'z',other=horizontal?'z':'x'
    for(let j=0;j<=1;j++){
      const at=(i,k)=>path[i][j][k]
      let backward=0
      for(let i=1;i<path.length;i++)backward=max(backward,at(i-1,axis)-at(i,axis))
      assert(backward<.00001,JSON.stringify({axis,fixed,backward,j}))
      if(fixed===.5){
        const travel=at(50,axis)-at(0,axis)
        const drift=abs(at(50,other)-at(0,other))
        assert(travel>.05&&drift<.006)
        axes.push({axis,part:j?'hand':'mouse',travel,drift})
      }
    }
  }
}
console.log('Centre sweeps',axes)
for(const fps of [24,30,60,120]){
  const dt=1/fps, run=createDeskMotion()
  const from=settled(0,1).mouse,to=settled(1,0).mouse
  for(let i=0;i<fps;i++)run({},{x:0,y:1},dt,i*dt)
  const distance=hypot(to.x-from.x,to.z-from.z)
  let prev=from,previous=0,step50=1,step95=1,maxSpeed=0
  for(let i=1;i<=fps;i++){
    const {mouse}=run({},{x:1,y:0},dt,1+i*dt)
    const alpha=1-hypot(mouse.x-to.x,mouse.z-to.z)/distance
    assert(alpha>=previous-1e-7&&alpha<=1)
    if(alpha>=.5)step50=min(step50,i*dt)
    if(alpha>=.95)step95=min(step95,i*dt)
    maxSpeed=max(maxSpeed,hypot(mouse.x-prev.x,mouse.z-prev.z)/dt)
    prev=mouse;previous=alpha
  }
  assert(step50<=.1&&step95<=.2&&maxSpeed<2.1)
  console.log({fps,step50,step95,maxSpeed})
}
const run=createDeskMotion()
let worstGaze=0,contactError=0,replicas=0
for(let i=0;i<480;i++){
  const t=i/60,dt=1/60,weight=.5+.5*cos(t*3)
  const input={yaw:1.09*sin(t*3.8),pitch:.72*cos(t*1.81),roll:.77*sin(t*1.1),
    leanX:.18*cos(t*1.12),leanZ:.124*sin(t*1.9),
    leftHand:{x:-.224+.31*cos(t*2.74),y:1.162+.31*sin(t*2.57),z:-.28+.092*sin(t*.79),confidence:weight}}
  const r=run(input,{x:.5+.5*sin(2*t),y:.5-.5*cos(t*2.01),left:i%90<5,scroll:i%75<13?1:0,typing:i%140<21?1:0},dt,t)
  main.update(r.pose,t,dt);main.root.updateMatrixWorld(true)
  const world=head.getWorldQuaternion(q)
  const expected=new T.Quaternion().setFromEuler(new T.Euler(input.pitch,input.yaw,input.roll,'YXZ'))
  worstGaze=max(worstGaze,world.angleTo(expected))
  contactError=max(contactError,palms[1].position.distanceTo(r.pose.deskHands[1]))
  if(i%59===0){
    replica.update(r.pose,t,dt);replica.root.updateMatrixWorld(true)
    assert.equal(digest(main,true),digest(replica,true))
    replicas++
  }
}
console.log({frames:480,replicas,worstGaze,contactError})
assert(worstGaze<1e-6)
assert(contactError<.003)
// The first-person shoulder adjustment must never move a hand or change the
// character's regular pose on the next frame in another view.
const seat=require('../seat.json')
const eye=new T.Vector3(seat.pos[0],seat.pos[2],-seat.pos[1])
const firstPerson=createAvatar()
const otherPalms=['Left palm','Right palm'].map(n=>firstPerson.root.getObjectByName(n))
let difference=0
for(let i=0;i<240;i++){
  const t=i/30,dt=1/30
  const values={yaw:1.1*sin(t*2),pitch:.72*cos(t),roll:.63*sin(t),leanX:eye.x,leanZ:.028}
  if(i>120)values.rightHand={x:.41+.07*sin(12*t),y:1.22,z:-.255,confidence:.5+.5*sin(3*t)}
  const {pose}=run(values,{x:.5+.5*sin(4*t),y:.5+.5*cos(3*t),left:i%35<3,typing:i%70<12?1:0},dt,t)
  main.update(pose,t,dt)
  firstPerson.update(pose,t,dt,eye)
  for(let k=0;k<2;k++)difference=max(difference,palms[k].position.distanceTo(otherPalms[k].position))
  if(i%20===0){
    firstPerson.root.updateMatrixWorld(true)
    digest(firstPerson,true)
    firstPerson.update(pose,t,dt)
    firstPerson.root.updateMatrixWorld(true)
    main.root.updateMatrixWorld(true)
    assert.equal(digest(firstPerson,true),digest(main,true))
  }
}
assert(difference<1e-7)
console.log('PASS 240 first-person poses, return to other views, worst palm delta in meters',difference)
