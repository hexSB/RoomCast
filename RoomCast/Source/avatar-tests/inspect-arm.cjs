const esbuild=require('esbuild'),T=require('three')
esbuild.buildSync({stdin:{contents:"export * from './avatar'; export * from './arm-motion';",resolveDir:process.cwd()},format:'cjs',bundle:true,outfile:'avatar-tests/arm.cjs'})
const {createAvatar,createDeskMotion}=require('./arm.cjs')
const avatar=createAvatar()
const v=new T.Vector3()
function inspect(x,y,extra={},frames=18) {
 const update=createDeskMotion()
 let result
 for(let i=0;i<frames;i++) result=update({},{x,y,...extra},1/60,i/60)
 const {pose,mouse}=result
 avatar.update(pose,frames/60,1/60)
 avatar.root.updateMatrixWorld()
 const right=avatar.root.getObjectByName('Right palm')
 const pos=(f,relative=false)=>{
   const g=f.children[0].geometry.attributes.position
   const tip=new T.Vector3(0,100,0)
   for(let i=0;i<g.count;i++){
     v.fromBufferAttribute(g,i).applyMatrix4(f.matrixWorld)
     if(v.y<tip.y)tip.copy(v)
   }
   if(relative)tip.sub(new T.Vector3(mouse.x,.777,mouse.z)).applyAxisAngle(new T.Vector3(0,1,0),-mouse.yaw)
   return tip.toArray().map(n=>Math.round(1000*n)).join(',')
 }
 const palm=right.position.toArray().map(n=>Math.round(1000*n))
 let mic=1,desk=1
 for(const mesh of avatar.root.children.filter(o=>o.isMesh)){
   const p=mesh.geometry.attributes.position
   for(let i=0;i<p.count;i++){
     v.fromBufferAttribute(p,i)
     if(v.y>.851)mic=Math.min(mic,Math.hypot(v.x-.38,v.z+.356))
     if(v.z<-.3)desk=Math.min(desk,v.y)
   }
 }
 const left=avatar.root.getObjectByName('Left palm')
 console.log(x,y,JSON.stringify(extra),palm.join(','),Math.round(mic*1000),Math.round(desk*1000),
 right.children.filter(o=>o.isGroup).map(g=>pos(g,!extra.typing)).join('  '),extra.typing?left.children.filter(o=>o.isGroup).map(g=>pos(g,false)).join('  '):'')
}
for(const x of [0,.5,1]) for(const y of [0,.5,1])inspect(x,y)
for(const sample of [{left:true},{right:true},{scroll:1}]) inspect(.5,.5,sample)
for(let i=15;i<45;i+=2)inspect(.5,.5,{typing:1},i)
