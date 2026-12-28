// Sakurada Fumiriya (VRoid beta, CC0). The pinned VRM 0 file is binary
// glTF with chair-compatible axes, identity rest rotations and named morphs.
import * as T from 'three'
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js'
import {createAvatar} from './avatar.js'

const V=(...args)=>new T.Vector3(...args)
const Q=()=>new T.Quaternion()
const scale=1.12

// Clip by skin weights once, so the POV sees sleeves and hands even when
// the camera is looking down through what would otherwise be the collar.
function armIndex(mesh){
  const {index,attributes:{skinIndex,skinWeight}}=mesh.geometry
  const arm=mesh.skeleton.bones.map(b=>/_(UpperArm|LowerArm|Hand|Thumb|Index|Middle|Ring|Little)/.test(b.name))
  const keep=Array.from({length:skinIndex.count},(_,i)=>{
    let weight=0
    for(let j=0;j<4;j++)if(arm[skinIndex.getComponent(i,j)])weight+=skinWeight.getComponent(i,j)
    return weight>.5
  })
  const indices=[]
  for(let i=0;i<index.count;i+=3){
    const a=index.getX(i),b=index.getX(i+1),c=index.getX(i+2)
    if(keep[a]&&keep[b]&&keep[c])indices.push(a,b,c)
  }
  return new T.Uint16BufferAttribute(indices,1)
}

function makeArm(bones,side,s){
  const bone=name=>bones[side+name]
  const upper=bone('UpperArm'),lower=bone('LowerArm'),hand=bone('Hand')
  hand.scale.setScalar(.91)
  const o=new T.Object3D()
  const fingers=Array.from({length:4},()=>new T.Object3D())
  const chains=['Index','Middle','Ring','Little','Thumb'].map(name=>
    ['Proximal','Intermediate','Distal'].map(j=>bone(name+j)))
  let mouseGrip=0
  const joints=fingers.map((f,i)=>angle=>{
    const [base,mid,end]=chains[i]
    // The T-pose extends along signed X. Remove its small baked fan.
    const contact=[-.035,.015,-.10,-.10][i]+mouseGrip*[.051,.041,0,0][i]
    base.rotation.set(0,f.rotation.y+s*[-.14,-.06,0,0][i],s*(f.rotation.x+contact),'YXZ')
    mid.rotation.z=s*(angle-.30)
    end.rotation.z=s*(.49*angle-.18)
  })
  function articulate(grip,lift,wrist,thumb){
    mouseGrip=grip
    const [base,mid,end]=chains[4]
    base.rotation.set(0,-s*(.47*grip+.94*thumb+.2*(1-lift)),-s*(.37+.04*grip+.46*thumb-.30*lift),'YXZ')
    mid.rotation.y=-s*(.23*grip+.52*thumb)
    end.rotation.y=-s*(.13*grip+.38*thumb)
  }
  const socketRest=upper.position.clone()
  const across=V(s,0,0),rest=Q().setFromAxisAngle(V(0,1,0),s*Math.PI/2)
  function aim(parent,child,from,to,reference=Q()){
    const line=to.clone().sub(from)
    const rotation=Q().setFromUnitVectors(across.clone().applyQuaternion(reference),line.clone().normalize()).multiply(reference)
    parent.quaternion.copy(parent.parent.getWorldQuaternion(Q())).invert().multiply(rotation)
    child.position.copy(across).multiplyScalar(line.length()/scale)
  }
  function bind(shoulder,elbow,wrist,drive){
    const palm=o.quaternion.clone().multiply(rest)
    const grip=wrist.clone().add(V(0,-.005*drive,.003).applyQuaternion(o.quaternion))
    // Solve in world space, then express each result in the parent frame.
    // Translating the child joint preserves the exact grip during long reaches.
    const socket=upper.parent.localToWorld(socketRest.clone()).lerp(shoulder,.53)
    upper.position.copy(upper.parent.worldToLocal(socket.clone()))
    aim(upper,lower,socket,elbow)
    // Carry the palm twist back to the elbow instead of collapsing
    // the wrist when the user turns from the keyboard to a wave.
    aim(lower,hand,elbow,grip,palm)
    hand.quaternion.copy(lower.getWorldQuaternion(Q())).invert().multiply(palm)
  }
  return {o,fingers,joints,articulate,bind}
}

// The packed face and hair each share one vertex set across materials.
// Three caches morph textures per geometry. Keep material order and separate
// transparent layers from opaque shadow casters while sharing those buffers.
function groupLayers(layers){
  if(layers.length<2)return
  const first=layers[0],geometry=first.geometry
  const indices=new Uint16Array(layers.reduce((n,m)=>n+m.geometry.index.count,0))
  let offset=0
  first.material=layers.map((mesh,i)=>{
    const {index}=mesh.geometry
    indices.set(index.array,offset)
    geometry.addGroup(offset,index.count,i)
    offset+=index.count
    if(mesh!==first)mesh.removeFromParent()
    return mesh.material
  })
  geometry.setIndex(new T.BufferAttribute(indices,1))
}

export async function loadSakurada(releaseImages=false){
  const {scene:root,parser}=await new GLTFLoader().loadAsync('sakurada.glb')
  const json=parser.json
  const bones=Object.fromEntries(json.extras.humanBones.map(({bone,node})=>
    [bone,root.getObjectByName(json.nodes[node].name)]))
  root.scale.setScalar(scale)
  bones.hips.position.set(0,0,-.02/scale)
  for(const [side,s] of [['left',-1],['right',1]]){
    bones[side+'UpperLeg'].rotation.set(1.49,-s*.15,0,'YXZ')
    bones[side+'LowerLeg'].rotation.x=-1.44
  }
  let highlight,dayGlint
  const faces=[],views=[],materials=[],layers=new Map()
  root.traverse(mesh=>{
    if(!mesh.isSkinnedMesh)return
    mesh.frustumCulled=false
    const mat=mesh.material
    if(releaseImages&&mat.map?.image instanceof ImageBitmap)
      mat.map.onUpdate=texture=>texture.image.close()
    const head=mesh.morphTargetInfluences || mat.name.includes('HAIR')
    mesh.castShadow=!mat.transparent
    mesh.receiveShadow=!head
    // Mix room light with the authored unlit palette to keep eyes legible.
    mesh.material=new T.MeshLambertMaterial({
      name:mat.name,map:mat.map,color:mat.color.clone().multiplyScalar(.72),side:mat.side,
      emissive:mat.color.clone().multiplyScalar(.36),emissiveMap:mat.map,
      alphaTest:mat.alphaTest,transparent:mat.transparent,depthWrite:!mat.transparent
    })
    if(mat.name.includes('EyeHighlight')){
      highlight=mesh.material
      dayGlint=highlight.emissive.clone()
    }
    materials.push(mesh.material)
    if(head){
      if(!layers.has(mesh.parent))layers.set(mesh.parent,[[],[]])
      layers.get(mesh.parent)[Number(mat.transparent)].push(mesh)
    }else{
      const full=mesh.geometry.index,arms=armIndex(mesh)
      views.push(name=>{
        mesh.visible=name!=='head'||arms.count>0
        mesh.geometry.setIndex(name==='head'?arms:full)
      })
    }
  })
  for(const passes of layers.values())for(const pass of passes){
    if(!pass.length)continue
    groupLayers(pass)
    const mesh=pass[0]
    if(mesh.morphTargetInfluences)faces.push(mesh.morphTargetInfluences)
    views.push(name=>{mesh.visible=name!=='head'&&name!=='keys'})
  }
  function body(pivot,chest,neck){
    bones.hips.position.y=(pivot.position.y+.012)/scale
    bones.spine.quaternion.copy(pivot.quaternion)
    bones.chest.quaternion.copy(chest.quaternion)
    bones.neck.quaternion.copy(neck.quaternion)
  }
  function face(left,right,mouth,smile,brow){
    for(const values of faces){
      values[0]=left;values[1]=right;values[2]=mouth
      values[3]=smile;values[4]=brow
    }
  }
  const arms=[makeArm(bones,'left',-1),makeArm(bones,'right',1)]
  function gaze(yaw,pitch){
    // The oversized irises reach the lids well before the tracked gaze limit.
    bones.leftEye.rotation.set(.45*pitch,.48*yaw,0,'YXZ')
    bones.rightEye.rotation.copy(bones.leftEye.rotation)
  }
  const avatar=createAvatar({root,body,face,arms,gaze})
  function lighting(dark,meters){
    // Keep the unlit VRoid palette in daylight, but let monitor light
    // determine skin and clothing brightness when the room goes dark.
    for(const mat of materials)mat.emissiveIntensity=dark ? .03 : 1
    // The existing glints follow the iris bones. Reuse the desk's metering,
    // including its immediate reset when a feed is withdrawn.
    if(dark){
      highlight.emissive.copy((meters[1]??meters[0]).light.color).lerp(meters[0].light.color,.28)
      highlight.emissiveIntensity=1
    }else highlight.emissive.copy(dayGlint)
  }
  return {...avatar,lighting,view:name=>views.forEach(set=>set(name))}
}
