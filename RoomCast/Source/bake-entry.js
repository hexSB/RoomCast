import fs from 'node:fs'
import {createAvatar} from './avatar.js'
import * as T from 'three'
const {root,update}=createAvatar()
update({},1,.03)
root.updateMatrixWorld()
const vd=[],faces=[],skip=[],strength=[]
const v=new T.Vector3()
root.traverse(o=>{
  if(!o.isMesh)return
  const {position:p,normal:n}=o.geometry.attributes
  const b=vd.length/6
  const face=o.userData.flexible
  const flex=o.reshape && o.parent===root
  for(let i=0;i<p.count;i++){
    v.fromBufferAttribute(p,i).applyMatrix4(o.matrixWorld)
    vd.push(...v.toArray())
    let m=1
    if(v.y<.71)m=.20+.61*Math.pow(v.y/.71,1.8)
    if(face)m=1
    strength.push(m)
    v.fromBufferAttribute(n,i).transformDirection(o.matrixWorld)
    vd.push(...v.toArray())
    skip.push(face?0:flex?1:2)
  }
  if(!face){
    const idx=o.geometry.index?.array??Array.from({length:p.count},(_,i)=>i)
    for(const i of idx)faces.push(b+i)
  }
})
console.log('Coordinates',vd.length/6,'Triangles',faces.length/3)
fs.writeFileSync('readouts/bake.bin',Buffer.concat([new Uint32Array([vd.length/6,faces.length/3]),new Float32Array(vd),new Uint32Array(faces),new Float32Array(strength),new Uint8Array(skip)].map(a=>Buffer.from(a.buffer))))
