// Draws several parts of one rig in a single call. Every pixel samples each map
// and keeps the one of its own part, so the filtering and mips match separate draws.
import * as T from 'three'

function copy(attributes,refs){
  const {itemSize,normalized,array}=attributes[0]
  const out=new T.BufferAttribute(new array.constructor(refs.length*itemSize),itemSize,normalized)
  refs.forEach(([part,v],i)=>{
    const {array}=attributes[part]
    for(let k=0;k<itemSize;k++)out.array[i*itemSize+k]=array[v*itemSize+k]
  })
  return out
}
export function mergeLayers(meshes){
  // Three.js draws a transparent two-sided part twice, back faces first.
  const parts=meshes.flatMap(mesh=>{
    const {material}=mesh,both=material.side===T.DoubleSide
    return (both?material.transparent?[-1,1]:[0]:[1]).map(face=>({mesh,material,face}))
  })
  const refs=[],indices=[],ids=[]
  parts.forEach(({mesh},part)=>{
    const seen=new Map()
    for(const v of mesh.geometry.index.array){
      if(!seen.has(v)){seen.set(v,refs.length);refs.push([part,v]);ids.push(part)}
      indices.push(seen.get(v))
    }
  })
  const geometry=new T.BufferGeometry(),first=meshes[0]
  if(refs.length>65535)throw Error('Too many vertices in one draw')
  geometry.setIndex(new T.Uint16BufferAttribute(indices,1))
  for(const k of Object.keys(first.geometry.attributes))
    geometry.setAttribute(k,copy(parts.map(p=>p.mesh.geometry.attributes[k]),refs))
  geometry.setAttribute('part',new T.Float32BufferAttribute(ids,1))
  const morphs=first.geometry.morphAttributes
  for(const k in morphs)geometry.morphAttributes[k]=morphs[k].map((_,i)=>copy(parts.map(p=>p.mesh.geometry.morphAttributes[k][i]),refs))
  geometry.morphTargetsRelative=first.geometry.morphTargetsRelative

  const maps=[...new Set(parts.map(p=>p.material.map).filter(Boolean))]
  const pick=fn=>parts.map((p,i)=>`float(partId==${i})*${fn(p)}`).join('+')
  const float=n=>Number.isInteger(n)?n+'.':String(n)
  const color=({r,g,b})=>`vec3(${[r,g,b].map(float).join()})`
  const own=maps.length?`vec2 partDx=dFdx(partUV),partDy=dFdy(partUV);vec4 texel=vec4(1.);
    ${maps.map((_,m)=>`if(${parts.map((p,i)=>maps.indexOf(p.material.map)===m?`partId==${i}`:'').filter(Boolean).join('||')})texel=textureGrad(partMaps[${m}],partUV,partDx,partDy);`).join('else ')}`:'vec4 texel=vec4(1.);'
  const cut=`
    int partId=int(partIndex+.5);
    ${own}
    float side=${pick(p=>float(p.face))};
    if(texel.a<${pick(p=>float(p.material.alphaTest))})discard;`
  const glow=new Float32Array(parts.length*3),uniforms={partMaps:{value:maps},partGlow:{value:glow}}
  function compile(fragment){
    return shader=>{
      Object.assign(shader.uniforms,uniforms)
      shader.vertexShader=shader.vertexShader.replace('void main() {',`attribute float part;
        varying float partIndex;varying vec2 partUV;
        void main() {partIndex=part;partUV=uv;`)
      shader.fragmentShader=fragment(shader.fragmentShader.replace('void main() {',`
        ${maps.length?`uniform sampler2D partMaps[${maps.length}];`:''}
        uniform vec3 partGlow[${parts.length}];
        varying float partIndex;varying vec2 partUV;
        void main() {`))
    }
  }
  const material=new first.material.constructor({name:first.material.name,side:T.DoubleSide,forceSinglePass:true,
    transparent:first.material.transparent,depthWrite:first.material.depthWrite,emissive:0xffffff})
  const key=JSON.stringify(parts.map(({material:m,face,mesh})=>[face,mesh.receiveShadow,maps.indexOf(m.map),m.color,m.alphaTest,m.roughness,m.metalness]))
  material.customProgramCacheKey=()=>key
  material.onBeforeCompile=compile(code=>code.replace('#include <map_fragment>',`${cut}
      if(side!=0.&&gl_FrontFacing!=(side>0.))discard;
      bool partShaded=${pick(p=>float(Number(p.mesh.receiveShadow)))}>.5;
      #define receiveShadow partShaded
      diffuseColor.rgb*=${pick(p=>color(p.material.color))};
      diffuseColor*=texel;`)
    .replace('#include <roughnessmap_fragment>',`float roughnessFactor=${pick(p=>float(p.material.roughness??0))};`)
    .replace('#include <metalnessmap_fragment>',`float metalnessFactor=${pick(p=>float(p.material.metalness??0))};`)
    .replace('#include <emissivemap_fragment>',`totalEmissiveRadiance*=(${parts.map((_,i)=>`float(partId==${i})*partGlow[${i}]`).join('+')})*texel.rgb;`))
  const mesh=first.isSkinnedMesh?new T.SkinnedMesh(geometry,material):new T.Mesh(geometry,material)
  if(first.isSkinnedMesh)mesh.bind(first.skeleton,first.bindMatrix)
  mesh.name=first.name
  mesh.frustumCulled=first.frustumCulled
  mesh.castShadow=first.castShadow
  mesh.receiveShadow=parts.some(p=>p.mesh.receiveShadow)
  // One-sided parts cast from their back faces, like the shadow pass does by default.
  mesh.customDepthMaterial=new T.MeshDepthMaterial({depthPacking:T.RGBADepthPacking})
  mesh.customDepthMaterial.customProgramCacheKey=()=>key
  mesh.customDepthMaterial.onBeforeCompile=compile(code=>code.replace('#include <map_fragment>',`${cut}
      if(side!=0.&&gl_FrontFacing==(side>0.))discard;`))
  // The parts keep their own materials for lighting changes.
  const lit=mesh.userData.parts=parts.map(p=>p.material)
  mesh.onBeforeRender=()=>lit.forEach((m,i)=>{
    glow[i*3]=m.emissive.r*m.emissiveIntensity
    glow[i*3+1]=m.emissive.g*m.emissiveIntensity
    glow[i*3+2]=m.emissive.b*m.emissiveIntensity
  })
  first.parent.add(mesh)
  for(const m of meshes){
    m.removeFromParent()
    m.geometry=null // Lets go of the whole model file.
  }
  return mesh
}
