// Render the same scene and bounded packet used by the detached output.
import assert from 'node:assert/strict'
import {build} from 'esbuild'
import {chromium} from 'playwright'
import fs from 'node:fs'
import path from 'node:path'

const app=path.resolve('../RoomCast.app/Contents/Resources/Studio')
const {outputFiles}=await build({stdin:{resolveDir:process.cwd(),contents:`
  export {createPerformance} from './performance'
  export {makeRenderer} from './stage'
  export {encodeScene,decodeScene} from './link'
  export {lookFromDesk} from './head-view'
  export {createDeskMotion} from './arm-motion'
  export * as T from 'three'
`},bundle:true,globalName:'api',write:false})
const browser=await chromium.launch({channel:'chrome',args:['--use-angle=metal','--enable-unsafe-swiftshader']})
try{
  const page=await browser.newPage()
  await page.route('**/*',route=>{
    const url=new URL(route.request().url())
    if(url.origin!=='http://localhost')return route.abort()
    if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:'<canvas></canvas>'})
    return route.fulfill({path:path.join(app,path.basename(url.pathname))})
  })
  await page.goto('http://localhost/')
  await page.addScriptTag({content:outputFiles[0].text})
  await page.evaluate(async()=>{
    const {makeRenderer,encodeScene,decodeScene,lookFromDesk,createDeskMotion,T}=api
    const canvas=document.querySelector('canvas'),room=await makeRenderer(canvas),motion=createDeskMotion()
    const bone=name=>room.scene.getObjectByName('J_Bip_'+name)
    const position=name=>bone(name).getWorldPosition(new T.Vector3()).toArray()
    const tips={},skeletons=new Set()
    let desk
    room.scene.traverse(mesh=>{
      if(mesh.material?.isShadowMaterial)desk=mesh.geometry
      if(mesh.isSkinnedMesh)skeletons.add(mesh.skeleton)
    })
    if(skeletons.size!==1)throw Error('Expected one shared skeleton')
    const faceLayers=room.scene.getObjectByName('Face').children
    if(faceLayers.length!==2||faceLayers.some(m=>m.geometry.groups.length!==5))
      throw Error('Missing face materials')
    // Compare against the full original index in homogeneous clip space,
    // independently of the renderer’s world-space sweep calculation.
    window.checkVisibility=async()=>{
      const original=await (await fetch('contact.bin')).arrayBuffer()
      const [count,length]=new Uint32Array(original,0,2)
      const full=new Uint32Array(original,8,length),out=new Uint8Array(count)
      const clip=new T.Vector4(),matrix=new T.Matrix4()
      let checks=0
      for(const view of ['face','room','keys','head','front']){
        await room.change(view)
        const angles=view==='head'?[0,5,9.99,10.01,18,25,35,44,52,60,69,79,90,100,140,175,-165,-95,-52,-22,-13,-7,0]:[0]
        for(const degrees of angles){
          const angle=degrees*Math.PI/180
          if(view==='head')lookFromDesk(room.camera,{yaw:angle,pitch:.6*Math.sin(angle),roll:.25*Math.sin(2*angle)})
          room.render({},{x:.29,z:-.49,yaw:0},1,1/60,[],checks%2===0)
          matrix.multiplyMatrices(room.camera.projectionMatrix,room.camera.matrixWorldInverse)
          for(let i=0;i<count;i++){
            clip.fromBufferAttribute(desk.attributes.position,i)
            clip.w=1
            const {x,y,z,w}=clip.applyMatrix4(matrix)
            out[i]=(x<-w)|((x>w)<<1)|((y<-w)<<2)|((y>w)<<3)|((z<-w)<<4)|((z>w)<<5)
          }
          const actual=desk.index.array,n=desk.drawRange.count
          let j=0
          for(let i=0;i<length;i+=3){
            const a=full[i],b=full[i+1],c=full[i+2]
            if(j<n&&actual[j]===a&&actual[j+1]===b&&actual[j+2]===c)j+=3
            else if(!(out[a]&out[b]&out[c]))throw Error('Visible triangle removed in '+view+' at '+degrees)
          }
          if(j!==n||view==='face'&&n>=length/2)throw Error('Incorrect desk draw range')
          checks++
        }
      }
      return checks
    }
    window.mirrorSeam=async()=>{
      await room.change('head')
      room.quality(1920)
      room.camera.rotation.set(-.06,Math.PI-.37,0,'YXZ')
      room.render({},{x:.29,z:-.49,yaw:0},1,1/60,[],false)
      // At this angle the panorama wraps inside a smooth patch of glass,
      // above the chair and clear of the vertical frame. A false mip level
      // draws a dotted line with abrupt horizontal jumps in otherwise soft light.
      const gl=canvas.getContext('webgl2'),w=80,h=395,pixels=new Uint8Array(w*h*4)
      gl.readPixels(390,canvas.height-80-h,w,h,gl.RGBA,gl.UNSIGNED_BYTE,pixels)
      let jump=0
      for(let i=4;i<pixels.length;i+=4){
        if(i%(4*w)===0)continue
        for(let k=i;k<i+3;k++)jump=Math.max(jump,Math.abs(pixels[k]-pixels[k-4]))
      }
      return jump
    }
    room.scene.traverse(mesh=>{
      if(!mesh.isSkinnedMesh||Array.isArray(mesh.material)||!mesh.material.map||!mesh.skeleton.bones.includes(bone('R_Hand')))return
      const {skinIndex,skinWeight}=mesh.geometry.attributes
      for(const i of new Set(mesh.geometry.index.array)){
        const name=mesh.skeleton.bones[skinIndex.getX(i)].name
        if(!/^J_Bip_[LR]_(Index|Middle|Ring|Little)3$/.test(name)||skinWeight.getX(i)<.5)continue
        const key=name.slice(6)
        tips[key]??=[]
        tips[key].push(()=>mesh.localToWorld(mesh.getVertexPosition(i,new T.Vector3())).y)
      }
    })
    window.draw=async(view,pose,t,activity)=>{
      await room.change(view)
      if(view==='head')lookFromDesk(room.camera,{yaw:0,pitch:-.35,roll:0})
      if(pose.rightHand?.axes){
        const sample=api.createPerformance()
        const input={pose,turn:1,amount:1}
        for(let i=0;i<30;i++)pose=sample(input,null,i/60,1/60,Infinity).pose
      }
      let state
      for(let i=0;i<30;i++)state=motion(pose,activity,1/60,t+i/60)
      const packet=encodeScene(1,{...state,view,t,dt:1/60,width:1920,camera:room.camera})
      await room.present(decodeScene(packet))
      for(const [side,key] of [['R','rightHand'],['L','leftHand']]){
        if(!pose[key]?.rotation)continue
        const localPalm=new T.Vector3(0,-1,0)
        const actual=localPalm.clone().applyQuaternion(bone(side+'_Hand').getWorldQuaternion(new T.Quaternion()))
        const expected=localPalm.applyQuaternion(new T.Quaternion().fromArray(pose[key].rotation))
        if(actual.distanceTo(expected)>1e-5)throw Error('Wrist orientation mismatch')
      }
      for(const side of ['L','R']){
        const eye=room.scene.getObjectByName('J_Adj_'+side+'_FaceEye')
        if(eye.rotation.y!==.48*(pose.gazeYaw??0)||eye.rotation.x!==.45*(pose.gazePitch??0))
          throw Error('Eye rotation did not survive the scene packet')
      }
      const points=['R_Hand','R_Index3','L_Index3','C_Head'].map(position)
      const face=room.scene.getObjectByName('Face').children[0]
      const heights=Object.fromEntries(Object.entries(tips).map(([k,get])=>[k,Math.min(...get.map(fn=>fn()))]))
      return {heights,points,face:face.visible,morphs:face.morphTargetInfluences,png:canvas.toDataURL().split(',')[1]}
    }
    window.reflection=async pose=>{
      await room.change('face')
      const source=document.createElement('canvas')
      source.width=320;source.height=180
      const ctx=source.getContext('2d')
      ctx.fillStyle='#338aff'
      ctx.fillRect(0,0,320,180)
      const {mouse}=motion(pose,null,1/60,1)
      const glint=room.scene.getObjectByName('Face').children.flatMap(o=>o.material).find(m=>m.name.includes('EyeHighlight'))
      const render=(screen,t=1)=>{
        room.render(pose,mouse,t,1/60,[null,screen],true)
        return glint.emissive.toArray()
      }
      const idle=render(null)
      const screen={revision:1,canvas:source}
      const shown=render(screen)
      const png=canvas.toDataURL().split(',')[1]
      const proto=CanvasRenderingContext2D.prototype,read=proto.getImageData
      let reads=0
      proto.getImageData=function(...args){reads++;return read.apply(this,args)}
      try{
        for(let i=1;i<=12;i++)render(screen,1+i/8)
        if(reads)throw Error('Unchanged monitor sampled again')
        ctx.fillStyle='#ff2200'
        ctx.fillRect(0,0,320,180)
        screen.revision++
        const changed=render(screen,3)
        if(reads!==1||changed[0]<=shown[0])throw Error('Changed monitor missed')
      }finally{proto.getImageData=read}
      return {idle,shown,withdrawn:render(null,3.1),png}
    }
  })
  const rest={yaw:0,pitch:0,roll:0,leanX:0,leanZ:0,blinkL:0,blinkR:0,mouth:0,smile:.45,brow:0}
  const peace={...rest,yaw:-.14,roll:.09,blinkL:1,smile:.9,mouth:.35,brow:.7,
    rightHand:{x:.305,y:1.31,z:-.154,confidence:1,fingers:[.87,0,0,1,1,1]}}
  function turn(angle){
    const pose={...rest}
    for(const s of [-1,1]){
      const hand={x:s*.26,y:1.29,z:-.16,confidence:1,fingers:[0,0,0,0,0,.65]}
      if(angle!==null)hand.axes={across:[s*Math.cos(angle),0,-Math.sin(angle)],back:[0,-1,0]}
      pose[s===1?'rightHand':'leftHand']=hand
    }
    return pose
  }
  fs.mkdirSync('readouts',{recursive:true})
  const results={}
  for(const [name,view,pose,activity] of [['front','front',{...rest,yaw:-.44}],['keys','keys',rest],
    ['head','head',rest],['peace','face',peace],['across','across',rest],['face','face',rest],
    ['glance','face',{...rest,gazeYaw:.21,gazePitch:-.08,blinkL:.06,blinkR:.035}],
    ['preset','face',turn(null)],['palm','face',turn(0)],['edge','face',turn(Math.PI/2)],
    ['back','face',turn(Math.PI)],['click','keys',rest,{x:.5,y:.5,left:true}],['typing','keys',rest,{x:.5,y:.5,typing:1}]]){
    const {heights,points,face,morphs,png}=await page.evaluate(args=>draw(...args),[view,pose,1,activity])
    assert(points.flat().every(Number.isFinite))
    assert.equal(face,!['keys','head'].includes(view))
    const expected=[pose.blinkL,pose.blinkR,pose.mouth,pose.smile,pose.brow]
    assert(morphs.every((value,i)=>Math.abs(value-expected[i])<.0001))
    results[name]={points,heights}
    fs.writeFileSync('readouts/sakurada-'+name+'.png',Buffer.from(png,'base64'))
  }
  const {idle,shown,withdrawn,png}=await page.evaluate(pose=>reflection(pose),rest)
  assert(shown[2]>shown[0]+.5)
  assert(withdrawn.every((v,i)=>Math.abs(v-idle[i])<1e-12))
  fs.writeFileSync('readouts/sakurada-glint.png',Buffer.from(png,'base64'))
  const {front,head,peace:raised,click,typing}=results
  assert(raised.heights.R_Index3>raised.heights.R_Ring3+.07)
  assert(raised.heights.R_Middle3>raised.heights.R_Little3+.07)
  assert(Math.abs(front.heights.R_Index3-head.heights.R_Index3)<1e-5)
  assert(front.heights.R_Index3>.803 && front.heights.R_Index3<.811)
  assert(click.heights.R_Index3<front.heights.R_Index3-.003)
  assert(click.heights.R_Middle3>click.heights.R_Index3+.003)
  assert(typing.points[0][0]<.08 && typing.heights.L_Middle3>.789 && typing.heights.L_Middle3<.795)
  console.log('PASS desk coverage and triangle order at',await page.evaluate(()=>checkVisibility()),'camera orientations')
  const jump=await page.evaluate(()=>mirrorSeam())
  assert(jump>0&&jump<24,'Unexpected mirror seam contrast '+jump)
  console.log('PASS Head POV mirror seam, maximum adjacent channel jump',jump)
  console.log('PASS Sakurada gaze, monitor glints, expressions, POV visibility, finger articulation, mouse and keyboard contact')
}finally{await browser.close()}
