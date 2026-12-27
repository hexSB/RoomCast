const esbuild = require('esbuild'),assert=require('node:assert/strict')
esbuild.buildSync({entryPoints:['avatar.js'],bundle:true,format:'cjs',outfile:'avatar-tests/avatar.cjs'})
const {createAvatar}=require('./avatar.cjs')
console.time('build')
const a=createAvatar()
console.timeEnd('build')
let stats={},calls=0,tris=0
a.root.traverse(o=>{
  if(!o.isMesh) return;
  assert(o.geometry.attributes.position.array.every(Number.isFinite))
  assert(o.geometry.attributes.normal.array.every(Number.isFinite))
  const name=o.parent.name
  const x=stats[name] ||= {calls:0,tris:0}
  calls++; x.calls++; x.tris+=o.geometry.index.count/3; tris+=o.geometry.index.count/3
})
console.table(stats); console.log({calls,tris})
const start=performance.now()
for(let i=0;i<360;i++) {
  const t=i/60, c=Math.cos(t*3),s=Math.sin(t*3)
  a.update({yaw:1.1*s,pitch:.72*c,roll:.72*s,leanX:.19*s,leanZ:-.18*c,blinkL:.5+.5*c,blinkR:.5+.5*s,mouth:.5+.5*c,smile:.5+.5*s,brow:.5+.5*c,
    leftHand:{x:-.31+.26*c,y:1.27+.4*s,z:-.36+.2*c},rightHand:null},t,1/60)
  if(i%30===0) a.root.traverse(o=>{
    if(!o.isMesh) return
    assert(o.geometry.attributes.position.array.every(Number.isFinite))
    assert(o.geometry.attributes.normal.array.every(Number.isFinite))
  })
}
console.log('Update ms:',(performance.now()-start)/360)
