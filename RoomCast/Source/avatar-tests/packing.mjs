// Verify that runtime packing is lossless for every channel RoomCast renders.
import {homedir} from 'node:os'
import {join} from 'node:path'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
function parse(path){
  const b=readFileSync(path),end=20+b.readUInt32LE(12)
  const m=JSON.parse(b.subarray(20,end)),bin=b.subarray(end+8)
  assert.equal(Math.ceil(m.buffers[0].byteLength/4)*4,bin.length)
  const view=i=>{const v=m.bufferViews[i];return bin.subarray(v.byteOffset,v.byteOffset+v.byteLength)}
  const attr=i=>view(m.accessors[i].bufferView)
  const map=mat=>view(m.images[m.textures[mat.pbrMetallicRoughness.baseColorTexture.index].source].bufferView)
  return {m,attr,map}
}
const old=parse(process.env.ROOMCAST_SAKURADA||join(homedir(),'Documents/local_exports/RoomCast-avatar-options/Sakurada_Fumiriya.vrm'))
const next=parse('../RoomCast.app/Contents/Resources/Studio/sakurada.glb')
assert.deepEqual(next.m.nodes,old.m.nodes.map(n=>n.skin==null?n:{...n,skin:0}))
assert.deepEqual(next.m.extras.humanBones,old.m.extensions.VRM.humanoid.humanBones)
assert.deepEqual(next.m.samplers,old.m.samplers)
assert.equal(old.m.materials.length,next.m.materials.length)
assert.equal(old.m.meshes.length,next.m.meshes.length)
assert.equal(next.m.skins.length,1)
next.m.materials.forEach((m,i)=>{
  const orig=old.m.materials[i]
  assert.equal(m.name,orig.name)
  assert.deepEqual(next.map(m),old.map(orig))
  for(const k of ['alphaMode','alphaCutoff','doubleSided'])assert.equal(m[k],orig[k])
  assert.deepEqual(m.pbrMetallicRoughness.baseColorFactor,orig.pbrMetallicRoughness.baseColorFactor)
})
old.m.skins.forEach(original=>{
  const s=next.m.skins[0]
  assert.equal(s.skeleton,original.skeleton)
  assert.deepEqual(s.joints,original.joints)
  assert.deepEqual(next.attr(s.inverseBindMatrices),old.attr(original.inverseBindMatrices))
})
for(const [i,mesh] of next.m.meshes.entries()){
  const before=old.m.meshes[i].primitives
  const original=before.map(p=>old.attr(p.indices)),packed=mesh.primitives.map(p=>{
    assert.equal(next.m.accessors[p.indices].componentType,5123)
    const data=next.attr(p.indices),expanded=Buffer.alloc(data.length*2)
    for(let i=0;i<data.length;i+=2)expanded.writeUInt32LE(data.readUInt16LE(i),2*i)
    return expanded
  })
  const triangles=packed.reduce((n,p)=>n+p.length/12,0)
  assert.deepEqual(Buffer.concat(original),Buffer.concat(packed))
  let index=0
  for(const p of mesh.primitives){
    let count=0
    do{
      const q=before[index++]
      assert.equal(p.material,q.material)
      for(const key of Object.keys(q.attributes))assert.deepEqual(old.attr(q.attributes[key]),next.attr(p.attributes[key]))
      if(q.targets){
        const labels=['EYE_Close_L','EYE_Close_R','MTH_A','MTH_Up','BRW_Surprised']
        assert.equal(p.targets.length,labels.length)
        labels.forEach((key,j)=>assert(p.extras.targetNames[j].endsWith('_'+key)))
        for(const [j,target] of p.targets.entries()){
          const from=q.extras.targetNames.indexOf(p.extras.targetNames[j])
          for(const k of ['POSITION','NORMAL'])assert.deepEqual(old.attr(q.targets[from][k]),next.attr(target[k]))
        }
      }
      count+=old.attr(q.indices).length
    }while(count<next.attr(p.indices).length*2)
    assert.equal(count,next.attr(p.indices).length*2)
  }
  assert.equal(index,before.length)
  console.log('PASS',mesh.name,triangles,'triangles',before.length,'->',mesh.primitives.length,'primitives')
}
console.log('PASS',next.m.materials.length,'maps, node transforms, skin weights, joints, inverse binds, retained expression deltas and ordered material indices')
