// The room standard. A shared room is one GLB with a seat and any screens
// marked by object name. See .claude/skills/roomcast-room/SKILL.md.
import * as T from 'three'
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js'
import {monitorKey} from './monitor-stream.js'

export const maxScreens=16 // Also the limit in link.js, room-service.cjs and monitor-service.cjs.
const V=(...p)=>new T.Vector3(...p)
export class RoomError extends Error{}
const reject=text=>{throw new RoomError(text)}

// The Windows app has no server. Its own browser profile keeps the rooms instead.
const app=window.chrome?.webview
const place=name=>'/rooms/'+encodeURIComponent(name)
async function keep(action,{name},file){
  const rooms=await caches.open('rooms')
  if(action==='read'){
    if(!name)return new Response(null,{status:204})
    const saved=await rooms.match(place(name))
    if(!saved)throw Error('Room no longer available')
    return saved
  }
  if(action==='import')await rooms.put(place(name),new Response(file))
  if(action!=='list')return localStorage.setItem('rc.room',name)
  const names=(await rooms.keys()).map(r=>decodeURIComponent(new URL(r.url).pathname.slice(7))).sort()
  const room=localStorage.getItem('rc.room')
  return Response.json({room:names.includes(room)?room:'',rooms:names})
}
async function storedRoom(){
  const name=localStorage.getItem('rc.room')
  return name&&await (await caches.open('rooms')).match(place(name))||new Response(null,{status:204})
}

export async function roomRequest(action,params={},body){
  if(app)return keep(action,params,body)
  const r=await fetch('/rooms/'+action+'?'+new URLSearchParams(params),{method:'POST',body,cache:'no-store',
    headers:{'X-RoomCast':'rooms',...(monitorKey?{'X-RoomCast-Monitor':monitorKey}:{})}})
  if(!r.ok)throw Error('Room request failed ('+r.status+')')
  return r
}

// Works from the drawn triangles, so any object rotation or scale is fine.
function screen(node,name){
  const corners=[],normal=V(),center=V()
  let area=0
  node.traverse(o=>{
    if(!o.isMesh)return
    const {index,attributes:{position}}=o.geometry
    const at=i=>V().fromBufferAttribute(position,index?index.getX(i):i).applyMatrix4(o.matrixWorld)
    for(let i=0;i<(index??position).count;i+=3){
      const [a,b,c]=[at(i),at(i+1),at(i+2)]
      const face=b.clone().sub(a).cross(c.clone().sub(a))
      if(o.matrixWorld.determinant()<0)face.negate()
      area+=face.length();normal.add(face)
      corners.push(a,b,c)
    }
  })
  if(!area||normal.length()<area*.999)reject(name+' must be one flat plane, not a box or a curved surface.')
  normal.normalize()
  if(Math.abs(normal.y)>.9)reject(name+' is lying flat. It must stand up like a monitor.')
  const right=V(0,1,0).cross(normal).normalize(),up=normal.clone().cross(right)
  const [w,h]=[right,up].map(axis=>{
    const along=corners.map(p=>p.dot(axis)),low=Math.min(...along),high=Math.max(...along)
    center.addScaledVector(axis,(low+high)/2)
    return high-low
  })
  center.addScaledVector(normal,corners[0].dot(normal))
  if(Math.min(w,h)<.08||Math.max(w,h)>3)reject(name+' is '+w.toFixed(2)+' × '+h.toFixed(2)+' m. Build the room in metres.')
  if(normal.dot(V(0,1.2,0).sub(center))<=0)reject(name+' faces away from the seat. Flip its normal.')
  const group=new T.Group()
  group.position.copy(center)
  group.quaternion.setFromRotationMatrix(new T.Matrix4().makeBasis(right,up,normal))
  return {group,w,h}
}

export async function readRoom(data){
  const {scene}=await new GLTFLoader().parseAsync(data,'')
  // The loader renames duplicates. userData keeps the name from the file.
  const named={}
  scene.traverse(o=>{if(o.userData.name)named[o.userData.name]??=o})
  const panels=Object.keys(named).filter(n=>n.startsWith('RoomCast_Screen')).sort((a,b)=>a.localeCompare(b,'en',{numeric:true}))
  const missing=['RoomCast_Seat',...(panels.length?[]:['RoomCast_Screen_1'])].filter(n=>!named[n])
  if(missing.length)reject('This room has no '+missing.join(', ')+'. Mark the seat and at least one screen, then export it again.')
  // A gap or a copy such as RoomCast_Screen_1.001 would otherwise be a silently wrong screen.
  const odd=panels.find((n,i)=>n!=='RoomCast_Screen_'+(i+1))
  if(odd)reject(odd+' is out of order. Name the screens RoomCast_Screen_1, RoomCast_Screen_2 and so on.')
  if(panels.length>maxScreens)reject('This room has '+panels.length+' screens. RoomCast can show up to '+maxScreens+'.')
  // Move the room so its seat lands under the avatar, facing the desk.
  scene.updateMatrixWorld(true)
  const seat=V().setFromMatrixPosition(named.RoomCast_Seat.matrixWorld)
  const ahead=V(0,0,-1).applyQuaternion(named.RoomCast_Seat.getWorldQuaternion(new T.Quaternion()))
  const turn=new T.Group(),root=new T.Group()
  scene.position.sub(seat)
  turn.rotation.y=-Math.atan2(-ahead.x,-ahead.z)
  turn.add(scene);root.add(turn)
  root.updateMatrixWorld(true)
  const screens=panels.map(name=>screen(named[name],name))
  const cameras={},lights=[],wallpaper=new Set(),materials=new Map()
  for(const [name,node] of Object.entries(named)){
    const view=/^RoomCast_Camera_([a-z]+)$/.exec(name)?.[1]
    if(view)node.traverse(o=>{
      if(!o.isPerspectiveCamera)return
      const camera=cameras[view]=new T.PerspectiveCamera(o.fov,16/9,.025,60)
      o.matrixWorld.decompose(camera.position,camera.quaternion,V())
    })
  }
  for(const name of panels)named[name].traverse(o=>{if(o.isMesh)wallpaper.add(o.material)})
  root.traverse(o=>{
    if(o.isLight)lights.push(o)
    if(!o.isMesh)return
    o.receiveShadow=true
    if(o.material.map)o.material.map.anisotropy=4
    if(!wallpaper.has(o.material))materials.set(o.material,{color:o.material.color.clone(),glow:o.material.emissiveIntensity})
  })
  // RoomCast lights every room the same way. Lamps belong in the textures.
  for(const light of lights)light.removeFromParent()
  let night=false
  function dark(on){
    if(on===night)return
    night=on
    for(const [mat,{color,glow}] of materials){
      if(mat.isMeshBasicMaterial){
        mat.color.copy(color)
        if(on)mat.color.multiply(new T.Color(.028,.043,.09))
      }else mat.emissiveIntensity=on?glow*.03:glow
    }
  }
  return {root,screens,cameras,dark}
}

// Null means the built-in bedroom.
export async function loadRoom(pending=false){
  const r=await (pending?fetch('/pending.glb',{headers:{'X-RoomCast-Monitor':monitorKey},signal:AbortSignal.timeout(30000)}):
    app?storedRoom():fetch('room.glb'))
  if(r.status===204)return null
  if(!r.ok)throw Error('Could not load the room')
  return readRoom(await r.arrayBuffer())
}

export async function setupRooms({hint,stage,link,replaceDesk}){
  const select=document.getElementById('room'),file=document.getElementById('roomFile'),button=document.getElementById('importRoom')
  let current=''
  function fail(e){
    select.value=current
    console.error(e)
    hint(e instanceof RoomError?e.message:'This room could not be used. Export it as an uncompressed .glb under 256 MB.',12000)
  }
  async function change(name,picked){
    if(button.disabled)return
    select.disabled=button.disabled=true
    hint('Checking the room…',0)
    let next,output
    try{
      if(picked&&(!/\.glb$/i.test(picked.name)||picked.size>256*1024*1024))throw Error('Invalid room file')
      const source=picked??await roomRequest('read',{name})
      const custom=name?await readRoom(await source.arrayBuffer()):null
      next=await stage.prepare(custom)
      if(picked)await roomRequest('import',{name},picked)
      if(link)output=await link.prepare(stage.view)
      if(!picked||link)await roomRequest('use',{name})
    }catch(e){
      output?.dispose()
      next?.dispose()
      if(link)await roomRequest('cancel').catch(console.error)
      fail(e)
      select.disabled=button.disabled=false
      return
    }
    // Send the commit and swap the local desk in one turn, before the next pose.
    const drawn=output?.commit()
    replaceDesk(next)
    await drawn
    if(![...select.options].some(o=>o.value===name))select.add(new Option(name,name))
    current=select.value=name
    select.disabled=button.disabled=false
    hint('')
  }
  select.onchange=()=>change(select.value)
  button.onclick=()=>file.click()
  function add(picked){
    if(!picked)return
    const typed=picked.name.replace(/\.glb$/i,'').replace(/[^A-Za-z0-9 _-]+/g,'-').replace(/^[^A-Za-z0-9]+/,'').slice(0,60)||'Room'
    // Mac and Windows treat "my room" and "My Room" as one file, so keep the saved spelling.
    const name=[...select.options].find(o=>o.value.toLowerCase()===typed.toLowerCase())?.value??typed
    change(name,picked)
  }
  file.onchange=()=>{
    const picked=file.files[0]
    file.value=''
    add(picked)
  }
  // Always take dropped files. Otherwise the window would leave RoomCast to open them.
  const drop=document.getElementById('drop')
  for(const type of ['dragover','drop'])addEventListener(type,e=>{
    if(!e.dataTransfer.types.includes('Files'))return
    e.preventDefault()
    drop.hidden=type==='drop'
    if(type==='drop')add(e.dataTransfer.files[0])
  })
  addEventListener('dragleave',e=>{if(!e.relatedTarget)drop.hidden=true})
  addEventListener('pointermove',()=>drop.hidden=true) // The pointer only moves again once a drag has ended.
  select.disabled=button.disabled=true
  try{
    const saved=await (await roomRequest('list')).json()
    for(const name of saved.rooms)select.add(new Option(name,name))
    current=select.value=saved.room
  }catch(e){console.error(e)}
  select.disabled=button.disabled=false
}
