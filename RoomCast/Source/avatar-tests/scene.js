import * as T from 'three'
import {createAvatar} from '../avatar'
const renderer = new T.WebGLRenderer({antialias:true,preserveDrawingBuffer:true})
renderer.setSize(950,1050)
renderer.setClearColor(0x544454)
const scene=new T.Scene(), camera=new T.PerspectiveCamera(30,950/1050,.01,30)
const avatar=createAvatar()
scene.add(avatar.root)
const hemi=new T.HemisphereLight(0xffeeee,0xffdecf,1.6)
scene.add(hemi)
function sun(c,p,x,y,z){
  const o=new T.DirectionalLight(c,p)
  o.position.set(x,y,z)
  scene.add(o)
}
sun(0xffe3c3,2.3,1,2,-1)
sun(0x99dfff,1.4,-2,.7,-1)
sun(0xffac6b,3,.8,1,2)
const desk = new T.Mesh(new T.BoxGeometry(1.3,.04,.45),new T.MeshStandardMaterial({color:0xaa8169}))
desk.position.set(0,.749,-.525)
scene.add(desk)
const gestures={
  preset:undefined,open:[0,0,0,0,0,.88],point:[.82,0,1,1,1,.16],
  peace:[.85,0,0,1,1,1],fist:[1,1,1,1,1,0]
}
const clipViews={
  wink:{blinkL:1,blinkR:.24,mouth:.2,smile:.68,brow:.98,roll:.15,pitch:-.19},
  down:{yaw:.6,pitch:-.72,roll:-.34,leanX:-.132,leanZ:-.134,mouth:.69},
  up:{yaw:-.26,pitch:.72,brow:.82,smile:.04,mouth:1,roll:-.24,leanZ:.1},
  near:{leftHand:{x:-.05,y:1.19,z:-.21},rightHand:{x:.14,y:1.25,z:-.155}},
  raise:{leftHand:{x:-.44,y:1.47,z:-.18},rightHand:{x:.5,y:1.61,z:-.22}},
  lower:{leftHand:{x:-.171,y:.82,z:-.24},rightHand:{x:.26,y:.868,z:-.315}}
}
const cams={
  face:[0,1.27,-1.42,0,1.256,-.05],angle:[-.923,1.53,-1.56,0,1.185,-.067],
  rear:[1.346,1.625,1.58,0,1.112,-.01],side:[2.15,1.157,-.5,0,1.037,-.16],
  wave:[.43,1.4,-2.08,0,1.11,-.04],body:[1.7,1.6,-3.1,0,.8,-.14],
  hands:[-.48,1.6,-.92,0,.819,-.425], back:[0,1.29,1.28,0,1.23,-.01]
}
for(const [view,fingers] of Object.entries(gestures)){
  clipViews[view]={rightHand:{x:.37,y:1.32,z:-.29,fingers}}
  cams[view]=[.28,1.37,-.72,.37,1.34,-.29]
}
window.draw=view=>{
  const [x,y,z,tx,ty,tz]=cams[view] || cams.wave
  camera.position.set(x,y,z)
  camera.lookAt(tx,ty,tz)
  desk.visible=view!=='body'
  avatar.update(view==='wave'?{smile:.83,mouth:.45,yaw:-.24,roll:.16,leanX:-.066,brow:.47,rightHand:{x:.42,y:1.32,z:-.294}}:clipViews[view] || {},1,1/60)
  renderer.render(scene,camera)
  console.log(view,renderer.info.render.calls,renderer.info.render.triangles)
  return renderer.domElement.toDataURL('image/png')
}
