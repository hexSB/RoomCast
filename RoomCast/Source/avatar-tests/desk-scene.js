import * as T from 'three'
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js'
import {createAvatar} from '../avatar'
import {createDeskMotion} from '../arm-motion'
const renderer=new T.WebGLRenderer({antialias:true,preserveDrawingBuffer:true})
renderer.setSize(1080,648)
renderer.shadowMap.enabled=true
renderer.shadowMap.type=T.PCFSoftShadowMap
const cam=new T.PerspectiveCamera(37,1080/648,.01,15)
const scene=new T.Scene()
const avatar=createAvatar()
scene.add(avatar.root)
const key=new T.DirectionalLight(0xffe4be,1.81)
key.position.set(-.7,2,-1.8);key.target.position.set(0,.8,-.45)
key.castShadow=true
key.shadow.mapSize.set(1536,1536)
Object.assign(key.shadow.camera,{left:-1,right:1,top:1,bottom:-1,near:.1,far:4})
key.shadow.camera.updateProjectionMatrix(); key.shadow.normalBias=.002
scene.add(key,key.target,new T.HemisphereLight(0xefeefe,0xfeeacd,1.81))
const loader=new GLTFLoader()
window.setUp=async()=>{
  const [{scene:room},{scene:mouse}]=await Promise.all([loader.loadAsync('cutaway.glb'),loader.loadAsync('mouse.glb')])
  for(const root of [room,mouse]) root.traverse(o=>{if(o.isMesh) o.receiveShadow=true})
  scene.add(room,mouse)
  avatar.root.getObjectByName('Neck pivot').visible=false
  window.draw=(view,sample,frames)=>{
    const run=createDeskMotion()
    for(let i=0;i<frames;i++){
      const {pose,mouse:{x,z,yaw}}=run({},sample,1/60,i/60)
      avatar.update(pose,i/60,1/60)
      mouse.position.set(x,.777,z)
      mouse.rotation.y=yaw
    }
    const [x,y,z,px,py,pz]={
      keys:[.08,1.245,-.15,.135,.806,-.416],
      mouse:[.182,1.084,-.433,.275,.807,-.468],
      type:[.018,1.163,-.305,-.01,.79,-.441],
      side:[.041,.867,-.495,.27,.828,-.452],
      far:[.021,1.467,-.238,.129,.804,-.431]
    }[view]
    cam.position.set(x,y,z);cam.lookAt(px,py,pz)
    renderer.render(scene,cam)
    return renderer.domElement.toDataURL('image/png')
  }
}
