import * as T from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import {loadSakurada} from './sakurada.js'
import {mergeLayers} from './layers.js'
import {monitorLight,nightDesk,sampleRoomGLSL} from './monitor-light.js'
import {createDeskMotion} from './arm-motion.js'
import {createPerformance} from './performance.js'
import {seat,lookFromDesk} from './head-view.js'
import {loadRoom,RoomError} from './rooms.js'

const ratio = 16/9, V = (x,y,z) => new T.Vector3(x,z,-y)
const clamp = T.MathUtils.clamp
const { sin, cos } = Math
function demoPose(t,view) {
  const positive=view==='front'
  const sway=sin(t*.82)
  return {
    yaw:(positive?-.24:0)+.17*sin(t*.86)-.088*cos(t*.47),
    roll:.05*sin(t*.79),pitch:-.043+.067*sin(t*1.54),
    leanX:.017*sway,leanZ:.013*cos(t*.79),
    mouth:.005,smile:.43+.15*sway,brow:.14+.09*cos(t*.9)
  }
}
function cameraAt({pos,target,width,ortho}) {
  const p=V(...pos),t=V(...target),w=width/2
  const cam=ortho ? new T.OrthographicCamera(-w,w,w/ratio,-w/ratio,.025,60) :
    new T.PerspectiveCamera(2*T.MathUtils.radToDeg(Math.atan(w/(ratio*p.distanceTo(t)))),ratio,.025,60)
  cam.position.copy(p);cam.lookAt(t)
  return cam
}
// One ray per pixel, through a perspective camera centered at the seated
// panorama origin. No intermediate cubemap, second scene or untextured edges.
// The desk depth mesh, hands, mouse and optional monitor planes remain 3D.
function makeSurround(){
  const mat=new T.ShaderMaterial({
    depthWrite:false,depthTest:false,toneMapped:false,
    uniforms:{roomMap:{value:null},head:{value:true},dark:{value:false}},
    vertexShader:`
      varying vec3 sight;
      varying vec2 flatUV;
      void main(){
        vec3 ray=vec3(position.x/projectionMatrix[0][0],position.y/projectionMatrix[1][1],-1.0);
        flatUV=position.xy*.5+.5;
        sight=ray*mat3(viewMatrix);
        gl_Position=vec4(position.xy,1.0,1.0);
      }`,
    fragmentShader:`
      uniform sampler2D roomMap;
      uniform bool head,dark;
      ${sampleRoomGLSL}
      varying vec3 sight;
      varying vec2 flatUV;
      void main(){
        gl_FragColor=sampleRoom(sight,flatUV);
        if(dark)gl_FragColor.rgb*=vec3(.028,.043,.09);
        #include <colorspace_fragment>
      }`
  })
  const mesh=new T.Mesh(new T.PlaneGeometry(2,2),mat)
  mesh.frustumCulled=false
  mesh.renderOrder=-100
  mesh.visible=false
  return mesh
}
async function load(path) {
  const r=await fetch(path)
  if(!r.ok)throw Error('Could not load '+path)
  return r
}
// Both desk passes use the same camera and neither casts a shadow. Keep
// triangle order, including every edge crossing a plane. Classify only on
// view changes or substantial head turns, never on ordinary animation.
function deskVisibility(geometry,indices){
  const positions=geometry.attributes.position
  const masks=new Uint8Array(positions.count)
  const visible=new T.BufferAttribute(new indices.constructor(indices.length),1)
  visible.setUsage(T.DynamicDrawUsage)
  geometry.setIndex(visible)
  const planes=new T.Frustum(),matrix=new T.Matrix4(),point=new T.Vector3()
  const lastRotation=new T.Quaternion(),turn=10*Math.PI/180
  let lastCamera
  return (camera,head)=>{
    if(lastCamera===camera&&(!head||lastRotation.angleTo(camera.quaternion)<turn))return
    lastCamera=camera
    lastRotation.copy(camera.quaternion)
    camera.updateMatrixWorld()
    planes.setFromProjectionMatrix(matrix.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse))
    // Head POV rotates about a fixed eye. In camera space a point at distance
    // r can move at most 2r sin(turn/2) before the next classification.
    const sweep=head?2*Math.sin(turn/2):0
    for(let i=0;i<masks.length;i++){
      point.fromBufferAttribute(positions,i)
      const margin=.01+(head?sweep*point.distanceTo(camera.position):0)
      let mask=0
      for(let j=0;j<6;j++)if(planes.planes[j].distanceToPoint(point)<-margin)mask|=1<<j
      masks[i]=mask
    }
    let n=0
    for(let i=0;i<indices.length;i+=3){
      const a=indices[i],b=indices[i+1],c=indices[i+2]
      if(masks[a]&masks[b]&masks[c])continue
      visible.array[n++]=a;visible.array[n++]=b;visible.array[n++]=c
    }
    geometry.setDrawRange(0,n)
    visible.clearUpdateRanges()
    if(n)visible.addUpdateRange(0,n)
    visible.needsUpdate=true
  }
}
// Desk/chair depth is independent of the high resolution room plates. It covers
// passing limbs correctly and receives the real-time shadow of the performer.
function occluder(data) {
  const [n,count]=new Uint32Array(data,0,2)
  const indices=new Uint32Array(data,8,count)
  const ix=n<65536?new Uint16Array(indices):indices
  const pos=new Int16Array(data,8+count*4,3*n)
  const positions=new Float32Array(pos.length)
  for(let i=0;i<pos.length;i++)positions[i]=pos[i]/15000
  const g=new T.BufferGeometry()
  g.setAttribute('position',new T.BufferAttribute(positions,3))
  g.setIndex(new T.BufferAttribute(ix,1))
  g.computeVertexNormals()
  const blocker=new T.Mesh(g,new T.MeshBasicMaterial({colorWrite:false,side:T.DoubleSide}))
  blocker.renderOrder=-10
  const receiver=new T.Mesh(g,new T.ShadowMaterial({
    opacity:.24,color:0x21112b,depthWrite:false,side:T.DoubleSide,
    polygonOffset:true,polygonOffsetFactor:-.5,polygonOffsetUnits:-.5,
  }))
  receiver.material.forceSinglePass=true
  receiver.receiveShadow=true
  const group=new T.Group()
  group.add(blocker,receiver)
  return {group,select:deskVisibility(g,ix)}
}
// Convert the actual lid hinge and VESA mounts in desk.py to Three coordinates.
// Each panel's local +Z points out of the glass, toward the seated user.
function desktopPanel(x,depth,yaw){
  const group=new T.Group()
  group.position.set(x,1.073,-depth)
  group.rotation.y=T.MathUtils.degToRad(yaw)
  group.translateZ(.00015)
  return group
}
function laptopPanel(){
  const group=new T.Group(),yaw=T.MathUtils.degToRad(33)
  const deck=new T.Euler(T.MathUtils.degToRad(27),yaw,0,'YXZ')
  group.position.copy(V(-.456,.577,.942)).add(V(0,.12,.006).applyEuler(deck))
  group.rotation.set(T.MathUtils.degToRad(-7),yaw,0,'YXZ')
  group.translateY(.111).translateZ(.0015)
  return group
}
function makeDisplay(scene,group,wPanel,hPanel){
  const glass=new T.PlaneGeometry(wPanel,hPanel),aspect=wPanel/hPanel
  const backing=new T.Mesh(glass,new T.MeshBasicMaterial({color:0x080a0c}))
  const video=new T.Mesh(glass,new T.MeshBasicMaterial({toneMapped:false}))
  // Stay just above the baked glass but below the laptop's camera notch.
  backing.position.z=.0002;video.position.z=.00041
  backing.renderOrder=-5;video.renderOrder=-4
  group.add(backing,video)
  group.visible=false
  scene.add(group)
  let width=0,height=0,source=null,revision=0
  function show(element){
    const native=element?.revision>0&&element.canvas
    const show=native||element?.readyState>=2 && element.videoWidth && element.videoHeight &&
       element.srcObject?.active && !element.srcObject.getVideoTracks()[0]?.muted
    group.visible=!!show
    const pixels=show?(native||element):null
    const w=native?native.width:element?.videoWidth,h=native?native.height:element?.videoHeight
    if(source===pixels&&(!pixels||(width===w&&height===h))){
      if(native&&element.revision!==revision){
        revision=element.revision
        video.material.map.needsUpdate=true
      }
      return
    }
    video.material.map?.dispose()
    video.material.map=null
    source=pixels
    if(!source)return
    width=w;height=h;revision=element.revision||0
    const texture=native?new T.CanvasTexture(source):new T.VideoTexture(source)
    texture.colorSpace=T.SRGBColorSpace
    texture.generateMipmaps=true
    texture.minFilter=T.LinearMipmapLinearFilter
    texture.needsUpdate=true // A static shared window may never send a second frame.
    video.material.map=texture
    video.material.needsUpdate=true
    video.scale.set(Math.min(1,width/height/aspect),Math.min(1,aspect*height/width),1)
  }
  return {show,video,group}
}
// These immutable plates are never edited or re-uploaded. Losing the graphics
// context ends the page's drawing, so release decoded pixels after upload.
async function plate(path){
  const response=await load(path)
  const image=await createImageBitmap(await response.blob(),{imageOrientation:'flipY'})
  const texture=new T.Texture(image)
  texture.flipY=false
  texture.needsUpdate=true
  texture.onUpdate=()=>image.close()
  texture.addEventListener('dispose',()=>image.close())
  return texture
}
async function staticMonitor(){
  const group=desktopPanel(.499,.681,-29)
  const texture=await plate('aurora.webp')
  texture.colorSpace=T.SRGBColorSpace
  const glass=new T.Mesh(new T.PlaneGeometry(.584,.3285),new T.MeshBasicMaterial({
    map:texture,color:0xe3e5ed,toneMapped:false
  }))
  glass.position.z=.00041
  glass.renderOrder=-4
  group.add(glass)
  return group
}
async function makeMouse(){
  const {scene:mouse}=await new GLTFLoader().loadAsync('mouse.glb')
  const shells=[]
  mouse.traverse(o=>{if(o.isMesh){o.castShadow=o.receiveShadow=true;shells.push(o)}})
  mergeLayers(shells)
  const c=document.createElement('canvas')
  c.width=c.height=96
  const ctx=c.getContext('2d'),shade=ctx.createRadialGradient(48,48,10,48,48,48)
  shade.addColorStop(0,'#23162aa6');shade.addColorStop(.5,'#23162a70');shade.addColorStop(1,'#23162a00')
  ctx.fillStyle=shade;ctx.fillRect(0,0,96,96)
  const foot=new T.Mesh(new T.PlaneGeometry(.093,.149),new T.MeshBasicMaterial({
    map:new T.CanvasTexture(c),transparent:true,depthWrite:false
  }))
  foot.position.y=.00033;foot.rotation.x=-Math.PI/2
  mouse.add(foot)
  return mouse
}
// The optional free camera has its own complete 3D cutaway, loaded only on demand.
async function getCutaway() {
  const {scene}=await new GLTFLoader().loadAsync('cutaway.glb')
  scene.updateMatrixWorld(true)
  const batches=new Map(), group=new T.Group()
  scene.traverse(o=>{
    if(!o.isMesh) return
    const mat=o.material
    if(!batches.has(mat))batches.set(mat,[])
    // Retain the cutaway's shared vertices through the material merge.
    const g=o.geometry.clone()
    g.applyMatrix4(o.matrixWorld)
    for(const k in g.attributes)if(!['position','normal','uv'].includes(k))g.deleteAttribute(k)
    if(!g.index)g.setIndex(Array.from({length:g.attributes.position.count},(_,i)=>i))
    if(!g.attributes.normal)g.computeVertexNormals()
    if(!g.attributes.uv)g.setAttribute('uv',new T.BufferAttribute(new Float32Array(g.attributes.position.count*2),2))
    batches.get(mat).push(g)
  })
  for(const [mat,geos] of batches){
    const geom=mergeGeometries(geos)
    if(!geom)continue
    const m=new T.Mesh(geom,mat)
    m.receiveShadow=true
    m.castShadow=!mat.transparent
    if(mat.name.includes('Smoke silver')){mat.metalness=.25;mat.roughness=.31}
    if(mat.name.includes('Twilight sky')){mat.emissive.set(0x394b86);mat.emissiveIntensity=.53;mat.roughness=.89;mat.metalness=0}
    if(mat.name.includes('Screen'))mat.emissiveIntensity=1.06
    group.add(m)
    for(const g of geos)g.dispose()
    for(const a of [geom.index,...Object.values(geom.attributes)])a.onUpload(()=>{a.array=null})
  }
  const lamp=new T.PointLight(0xffae63,1.17,2.95,2)
  lamp.position.set(-1.53,1.82,-.38)
  const glow=new T.PointLight(0x8abaff,.18,1.8,2)
  glow.position.set(-.55,1.26,-.859)
  group.add(lamp,glow)
  return group
}

// Each room owns its geometry, display textures and baked views. The avatar,
// camera output and WebGL context stay alive across changes.
function release(root){
  const resources=new Set()
  root.traverse(node=>{
    if(node.geometry)resources.add(node.geometry)
    if(node.skeleton)resources.add(node.skeleton)
    for(const material of [node.material].flat()){
      if(!material)continue
      resources.add(material)
      for(const value of Object.values(material))if(value?.isTexture)resources.add(value)
    }
  })
  for(const item of resources){
    item.dispose()
    if(item.isTexture)item.image?.close?.()
  }
}

async function environment(custom,cams,renderer){
  const scene=new T.Group(),surround=makeSurround()
  const [right,depth]=custom?[]:await Promise.all([staticMonitor(),load('contact.bin').then(r=>r.arrayBuffer())])
  scene.add(surround,custom?custom.root:right)
  let disposed=false
  // The bedroom is a set of baked pictures over this depth mesh. Imported rooms are real 3D.
  const {group:contact,select}=custom?{}:occluder(depth)
  if(contact)scene.add(contact)
  const displays=custom?custom.screens.map(({group,w,h})=>makeDisplay(scene,group,w,h)):
    [makeDisplay(scene,laptopPanel(),.34,.21),makeDisplay(scene,desktopPanel(-.065,.803,4),.584,.3285)]
  const power=custom?custom.screens.map(({w,h})=>Math.min(4,8.4*w*h)):[.56,1.62]
  const meters=displays.map(({group},i)=>monitorLight(scene,group,power[i],i%2?0xa480a6:0x395380))
  const blocker=contact?.children[0],depthOnly=blocker?.material
  const shaded=custom?null:nightDesk(meters)
  let camera, view='front', sequence=0, cutaway=null, pending=null
  const orbitBackground=new T.Color(0x0c1320)
  const textures=new Map()
  async function change(name){
    const id=++sequence
    let next, texture
    const head=name==='head'
    if(name==='orbit'){
      if(!cutaway&&!custom){
        pending??=getCutaway().catch(e=>{pending=null;throw e})
        cutaway=await pending
        if(disposed){release(cutaway);return false}
        if(!cutaway.parent){cutaway.visible=false;scene.add(cutaway)}
      }
      next=new T.PerspectiveCamera(41,ratio,.02,52)
      next.position.set(-2.41,1.95,2.72)
      if(custom?.cameras.orbit)next.position.copy(custom.cameras.orbit.position)
    }else{
      if(head){
        next=new T.PerspectiveCamera(seat.fov,ratio,.025,60)
        next.position.copy(V(...seat.pos))
        lookFromDesk(next,{yaw:0,pitch:0,roll:0})
      }else next=custom?.cameras[name]??cameraAt(cams[name])
      texture=textures.get(name)
      if(!texture&&!custom){
        texture=await plate(name+'.webp')
        texture.colorSpace=T.SRGBColorSpace
        if(head){
          texture.wrapS=T.RepeatWrapping
          texture.anisotropy=Math.min(4,renderer.capabilities.getMaxAnisotropy())
        }else{
          texture.minFilter=T.LinearFilter
          texture.generateMipmaps=false
        }
      }
    }
    if(id!==sequence){if(texture&&!textures.has(name))texture.dispose();return false}
    if(texture){
      textures.delete(name);textures.set(name,texture)
      while(textures.size>2){
        const [oldKey,old]=textures.entries().next().value
        textures.delete(oldKey);old.dispose()
      }
    }
    const orbit=name==='orbit'
    camera=next;view=name
    if(cutaway)cutaway.visible=orbit
    if(contact)contact.visible=!orbit
    for(const mat of [surround.material,shaded]){
      if(!mat)continue
      mat.uniforms.roomMap.value=texture
      mat.uniforms.head.value=head
    }
    return true
  }
  function update(world,screens,dark,t,dt,preview){
    displays.forEach(({show,video},i)=>{
      show(screens?.[i])
      meters[i].update(dark,video,t,dt)
    })
    // Keep texture withdrawal and light smoothing current while the private
    // window is minimized. The independent output still renders every pose.
    if(!preview)return
    const orbit=view==='orbit'||!!custom,head=view==='head'
    if(!orbit)select(camera,head)
    surround.visible=!orbit&&(head||dark)
    surround.material.uniforms.dark.value=dark
    world.background=orbit?orbitBackground:surround.visible?null:surround.material.uniforms.roomMap.value
    if(blocker)blocker.material=dark?shaded:depthOnly
    custom?.dark(dark)
    if(orbit&&cutaway)for(const child of cutaway.children){
      if(child.isLight)child.visible=!dark
      if(child.material?.name==='Frosted amber'){
        const mat=child.material
        mat.userData.daylight??=mat.emissiveIntensity
        mat.emissiveIntensity=dark?0:mat.userData.daylight
      }
    }
  }
  function dispose(){
    disposed=true
    sequence++
    scene.removeFromParent()
    if(blocker)blocker.material=depthOnly
    shaded?.dispose()
    for(const texture of textures.values())texture.dispose()
    release(scene)
  }
  return {scene,custom,contact,meters,change,update,dispose,cancelChange(){sequence++},
    get camera(){return camera},get view(){return view}}
}

// Shared 3D renderer. It only consumes solved scene data and local room assets.
// Importing this function alone excludes the interactive studio from the output.
export async function makeRenderer(canvas,strict=true){
  const renderer=new T.WebGLRenderer({canvas,antialias:true,alpha:false,powerPreference:'low-power'})
  if(strict)renderer.debug.onShaderError=()=>{throw Error('Room shader failed')}
  renderer.outputColorSpace=T.SRGBColorSpace
  renderer.shadowMap.enabled=true
  renderer.shadowMap.type=T.PCFSoftShadowMap
  renderer.setClearColor(0x0d121b)
  renderer.setSize(1920,1080,false)
  const scene=new T.Scene()
  const sky=new T.HemisphereLight(0xf5ebff,0xe0d6ed,1.47)
  const key=new T.DirectionalLight(0xffdcc5,1.48)
  key.position.set(-1.31,2.78,-1.46);key.target.position.set(0,.865,0)
  key.castShadow=true
  const shadow=key.shadow
  shadow.mapSize.set(1024,1024)
  Object.assign(shadow.camera,{left:-1.13,right:1.13,top:1.13,bottom:-1.13,near:.3,far:6})
  shadow.camera.updateProjectionMatrix()
  shadow.bias=-.00025;shadow.normalBias=.005
  const screen=new T.DirectionalLight(0x87c8ff,1.45)
  screen.position.set(1.19,.14,-2.8)
  const rim=new T.DirectionalLight(0xffc59a,1.36)
  rim.position.set(-.84,1.58,1.45)
  const bounce=new T.DirectionalLight(0xb19cff,.66)
  bounce.position.set(.9,2.05,.9)
  scene.add(sky,key,key.target,screen,rim,bounce)
  // A damaged room must never lock the user out. Fall back to the bedroom.
  let custom=null,problem=''
  try{custom=await loadRoom()}catch(e){
    console.error(e)
    problem=e instanceof RoomError?e.message:'Your room could not load, so the bedroom is shown. Import it again.'
  }
  const [cams,avatar,mouseModel]=await Promise.all([load('views.json').then(r=>r.json()),loadSakurada(),makeMouse()])
  scene.add(avatar.root,mouseModel)
  let active
  function useView(){
    const {view}=active
    canvas.dataset.orbit=String(view==='orbit')
    avatar.view(view)
    const extent=view==='orbit'?3.32:1.13
    Object.assign(shadow.camera,{left:-extent,right:extent,top:extent,bottom:-extent})
    shadow.camera.updateProjectionMatrix()
  }
  async function change(name){
    const current=active
    if(!await current.change(name)||current!==active)return false
    useView()
    return true
  }
  async function prepare(custom,view){
    const next=await environment(custom,cams,renderer)
    try{await next.change(view)}catch(e){next.dispose();throw e}
    return {
      dispose:next.dispose,
      commit(){
        active?.dispose()
        active=next
        scene.add(active.scene)
        if(active.contact)active.contact.children[1].visible=renderer.shadowMap.enabled
        useView()
      }
    }
  }
  const initial=await prepare(custom,'front')
  initial.commit()
  function quality(width) {
    if(canvas.width===width)return
    renderer.setSize(width,width/ratio,false)
    renderer.shadowMap.enabled=width!==1280
    if(active.contact)active.contact.children[1].visible=width!==1280
  }
  function render(pose,mouse,t,dt,screens,dark=false,preview=true) {
    if(strict && renderer.getContext().isContextLost())throw Error('Room context lost')
    const {camera,view,meters}=active
    active.update(scene,screens,dark,t,dt,preview)
    if(!preview)return
    const orbit=view==='orbit'||!!active.custom
    key.intensity=dark?.035:orbit?1.38:1.48
    rim.intensity=dark?.18:orbit?1.12:1.36
    sky.intensity=dark?.12:orbit?1.13:1.47
    screen.intensity=dark?.19:1.45
    bounce.intensity=dark?.06:.66
    avatar.lighting(dark,meters)
    avatar.update(pose,t,dt,view==='head'?camera.position:null)
    mouseModel.position.set(mouse.x,.777,mouse.z)
    mouseModel.rotation.y=mouse.yaw
    renderer.render(scene,camera)
  }
  async function present(frame,screens) {
    if(active.view!==frame.view && !await change(frame.view))throw Error('Room view interrupted')
    const {view,camera}=active
    if(canvas.width!==frame.width)quality(frame.width)
    if(view==='orbit'||view==='head'){
      if(view==='orbit')camera.position.fromArray(frame.position)
      camera.quaternion.fromArray(frame.rotation)
    }
    render(frame.pose,frame.mouse,frame.t,frame.dt,screens,frame.darkRoom)
  }
  return {scene,change,quality,render,present,prepare,cancelChange:()=>active.cancelChange(),problem,get custom(){return active.custom?.screens.length??0},
    get camera(){return active.camera},get view(){return active.view}}
}

export async function makeStage(canvas,publish=null){
  const room=await makeRenderer(canvas,!!publish)
  const motion=createDeskMotion()
  const sample=createPerformance(),started=performance.now()
  let last=started, waving=-Infinity, controls=null
  let tilt=0
  const input={pose:null,demo:true,amount:1,turn:1.6,smoothing:.62,comfort:true,tilt:0,holdView:false,
    darkRoom:false,desk:null,screens:Array(room.custom||2).fill(null)}
  async function change(name){
    if(!await room.change(name))return false
    bindControls()
    return true
  }
  function bindControls(){
    controls?.dispose();controls=null
    if(room.view==='orbit'){
      controls=new OrbitControls(room.camera,canvas)
      controls.target.set(-.16,.94,.04)
      controls.maxDistance=6.44;controls.minDistance=.3
      controls.maxPolarAngle=Math.PI-.12;controls.minPolarAngle=.12
      controls.maxTargetRadius=8
      controls.zoomToCursor=true
      // Zoom slows to a stop at the pivot. Keep the pivot ahead so scrolling flies on through the room.
      controls.addEventListener('start',()=>{
        const {target,object}=controls,ahead=target.clone().sub(object.position)
        if(ahead.length()<.8)target.copy(object.position).add(ahead.setLength(.8))
      })
      controls.enableDamping=true;controls.dampingFactor=.18
      controls.update()
    }
  }
  async function prepare(custom){
    room.cancelChange() // Ignore a slow bedroom plate requested just before the switch.
    const next=await room.prepare(custom,room.view)
    return {dispose:next.dispose,commit(){
      next.commit()
      input.screens=Array(room.custom||2).fill(null)
      bindControls()
    }}
  }
  function draw(now,preview=true){
    const view=room.view
    const t=(now-started)/1000,dt=clamp((now-last)/1000,0,.075);last=now
    const demo=!input.pose&&input.demo?demoPose(t,view):null
    const {pose:values,direction}=sample(input,demo,t,dt,(now-waving)/1000)
    if(view==='face')values.leanZ=Math.max(-.101,values.leanZ)
    if(!input.holdView)tilt+=clamp((input.tilt-tilt)*(1-Math.exp(-dt*9)),-dt*.85,dt*.85)
    if(view==='head'){
      lookFromDesk(room.camera,direction,tilt)
      // The seated eye point is fixed relative to the desk. Keep the shoulders
      // under that point, even when the user leans toward a real monitor.
      values.leanX=seat.pos[0]+.085*values.leanX
      values.leanZ=.028+.07*values.leanZ
    }
    const {pose,mouse}=motion(values,input.desk,dt,t)
    const screens=input.screens
    if(controls){
      controls.update()
      const lift=Math.max(0,.08-room.camera.position.y) // Stay above the floor.
      room.camera.position.y+=lift;controls.target.y+=lift
    }
    room.render(pose,mouse,t,dt,screens,input.darkRoom,preview)
    if(publish)publish({pose,mouse,t,dt,view,width:canvas.width,camera:room.camera,
      darkRoom:input.darkRoom,feeds:screens.map(s=>s?.revision?s.id:0)})
  }
  return {change,draw,prepare,input,get view(){return room.view},get custom(){return room.custom},problem:room.problem,wave(){waving=performance.now()},quality:room.quality}
}
