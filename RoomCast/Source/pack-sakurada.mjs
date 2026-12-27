// Build a renderer-only GLB from the checksum-pinned VRM in bundle.sh.
// Keep every triangle in order, all skin weights, and the original image bytes.
import {readFileSync,writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'

const raw=readFileSync(process.argv[2])
const end=20+raw.readUInt32LE(12)
const model=JSON.parse(raw.subarray(20,end))
const bin=raw.subarray(end+8)
const {accessors,bufferViews,images,textures}=model
const parts=[]
let size=0
function bytes(index){
  const {byteOffset,byteLength}=bufferViews[index]
  return bin.subarray(byteOffset,byteOffset+byteLength)
}
model.bufferViews=[]
function append(data,target){
  const index=model.bufferViews.push({buffer:0,byteOffset:size,byteLength:data.length,target})-1
  const pad=Buffer.alloc((4-data.length%4)%4)
  parts.push(data,pad)
  size+=data.length+pad.length
  return index
}

// The Lambert renderer uses the unlit base map for both color and emission.
// VRM thumbnails, normal maps and material presets never reach the shader.
const {humanoid,meta}=model.extensions.VRM
model.extras={humanBones:humanoid.humanBones,title:meta.title,license:meta.licenseName}
delete model.extensions
model.extensionsUsed=['KHR_materials_unlit']
model.images=[]
model.textures=[]
for(const material of model.materials){
  delete material.normalTexture
  delete material.emissiveTexture
  const map=material.pbrMetallicRoughness.baseColorTexture
  const texture=textures[map.index],image=images[texture.source]
  const source=model.images.push({...image,bufferView:append(bytes(image.bufferView))})-1
  map.index=model.textures.push({...texture,source})-1
}

model.accessors=[]
const kept=new Map()
function keep(index){
  if(!kept.has(index)){
    const attr=accessors[index]
    const view=append(bytes(attr.bufferView),bufferViews[attr.bufferView].target)
    kept.set(index,model.accessors.push({...attr,bufferView:view})-1)
  }
  return kept.get(index)
}
function remap(attributes){
  return Object.fromEntries(Object.entries(attributes).map(([name,i])=>[name,keep(i)]))
}
// The pinned model repeats the same rig for face, clothing and hair.
// Validate every joint and bind before sharing one Three.js bone texture.
const [rig]=model.skins
for(const skin of model.skins.slice(1)){
  assert.deepEqual(skin.joints,rig.joints)
  assert.equal(skin.skeleton,rig.skeleton)
  assert.deepEqual(bytes(accessors[skin.inverseBindMatrices].bufferView),
    bytes(accessors[rig.inverseBindMatrices].bufferView))
}
model.skins=[rig]
for(const node of model.nodes)if(node.skin!=null)node.skin=0
rig.inverseBindMatrices=keep(rig.inverseBindMatrices)
const channels=['EYE_Close_L','EYE_Close_R','MTH_A','MTH_Up','BRW_Surprised']
for(const mesh of model.meshes){
  const batches=[]
  for(const p of mesh.primitives){
    assert.equal(p.mode,4)
    const index=accessors[p.indices]
    assert.equal(index.componentType,5125)
    assert.equal(index.byteOffset,0)
    const data=bytes(index.bufferView)
    assert.equal(data.length,index.count*4)
    const last=batches.at(-1)
    // Only concatenate adjacent, identical draws on the same skin. Preserve
    // distinct materials, facial targets and transparent draw boundaries.
    if(!p.targets&&last?.primitive.material===p.material&&model.materials[p.material].alphaMode!=='BLEND'){
      assert.deepEqual(last.primitive.attributes,p.attributes)
      last.indices.push(data)
    }else batches.push({primitive:p,indices:[data]})
  }
  mesh.primitives=batches.map(({primitive:p,indices})=>{
    const data=Buffer.concat(indices)
    const compact=Buffer.allocUnsafe(data.length/2)
    // writeUInt16LE rejects overflow instead of silently truncating indices.
    for(let i=0;i<data.length;i+=4)compact.writeUInt16LE(data.readUInt32LE(i),i/2)
    const bufferView=append(compact,34963)
    p.indices=model.accessors.push({...accessors[p.indices],bufferView,componentType:5123,count:data.length/4})-1
    p.attributes=remap(p.attributes)
    if(p.targets){
      const names=p.extras.targetNames
      const selected=channels.map(key=>names.findIndex(name=>name.endsWith('_'+key)))
      assert(selected.every(i=>i>=0))
      p.targets=selected.map(i=>remap(p.targets[i]))
      p.extras.targetNames=selected.map(i=>names[i])
    }
    return p
  })
  // The renderer groups the face and hair by material pass. Each group
  // must address exactly the same vertices and expression channels.
  for(const p of mesh.primitives){
    assert.deepEqual(p.attributes,mesh.primitives[0].attributes)
    assert.deepEqual(p.targets,mesh.primitives[0].targets)
  }
}
model.buffers=[{byteLength:size}]
const json=Buffer.from(JSON.stringify(model))
const padded=Buffer.concat([json,Buffer.alloc((4-json.length%4)%4,32)])
function words(...values){
  const b=Buffer.alloc(values.length*4)
  values.forEach((n,i)=>b.writeUInt32LE(n,i*4))
  return b
}
writeFileSync(process.argv[3],Buffer.concat([
  words(0x46546c67,2,28+padded.length+size,padded.length,0x4e4f534a),padded,
  words(size,0x004e4942),...parts
]))
