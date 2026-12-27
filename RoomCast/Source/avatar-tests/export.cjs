const esbuild=require('esbuild'),{chromium}=require('playwright')
const assert=require('node:assert/strict')
async function test(){
  const out=await esbuild.build({stdin:{contents:`
    import {createAvatar} from './avatar.js'
    import {GLTFExporter} from 'three/addons/exporters/GLTFExporter.js'
    import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js'
    import {Box3,Vector3} from 'three'
    window.verify=async()=>{
      const {root,update}=createAvatar()
      update({yaw:-.076,smile:.41},1,.02)
      root.updateMatrixWorld(true)
      const glb=await new GLTFExporter().parseAsync(root,{binary:true,trs:true})
      const {scene}=await new GLTFLoader().parseAsync(glb,'')
      const bounds=new Box3().setFromObject(scene,true)
      let meshes=0,invalid=0
      scene.traverse(o=>{
        if(!o.isMesh) return
        meshes++
        for(const a of Object.values(o.geometry.attributes)) if(!a.array.every(Number.isFinite)) invalid++
      })
      const minY={}
      for(const hand of ['Left palm','Right palm']){
        const palm=root.getObjectByName(hand)
        minY[hand]=palm.children.filter(o=>o.isGroup).map(o=>new Box3().setFromObject(o,true).min.y)
      }
      return {bytes:glb.byteLength,meshes,invalid,min:bounds.min.toArray(),max:bounds.max.toArray(),minY}
    }
  `,resolveDir:process.cwd()},bundle:true,write:false})
  const b=await chromium.launch({channel:'chrome',headless:true})
  try{
    const page=await b.newPage()
    page.on('console',m=>console.log(m.text()))
    page.on('pageerror',e=>console.log(e.stack))
    await page.addScriptTag({content:out.outputFiles[0].text})
    const result=await page.evaluate(()=>window.verify())
    console.log(result)
    assert.equal(result.invalid,0)
    assert(result.meshes>30)
    assert(Math.abs(result.min[1]-.01)<.005)
    assert(Math.abs(result.max[1]-1.55)<.03)
  }finally{await b.close()}
}
test().catch(e=>{console.error(e);process.exitCode=1})
