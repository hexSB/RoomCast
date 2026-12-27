import {build} from 'esbuild'
import {chromium} from 'playwright'
import fs from 'node:fs'
const app=await build({stdin:{contents:`
import {createAvatar} from "./avatar.js"
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js'
window.figure = async function (){
   const {root,update}=createAvatar()
   update({yaw:-.076,smile:.41},1,.02)
   root.updateMatrixWorld(true)
   const data=await new GLTFExporter().parseAsync(root,{binary:true,trs:true})
   return new Promise(resolve=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result.split(',')[1]);reader.readAsDataURL(new Blob([data]))})
}
`,resolveDir:process.cwd()},bundle:true,write:false,format:'iife'})
const browser=await chromium.launch({channel:'chrome',headless:true,args:['--disable-extensions']})
try {
  const page=await browser.newPage()
  await page.addScriptTag({content:app.outputFiles[0].text})
  let model=Buffer.from(await page.evaluate(()=>figure()),'base64')
  fs.writeFileSync(process.env.OUT+'/work/Guest.glb',model)
  console.log('GUEST',model.length)
} finally {await browser.close()}
