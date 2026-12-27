const esbuild=require('esbuild'),{chromium}=require('playwright'),fs=require('node:fs'),path=require('node:path')
const root=process.env.ROOMCAST_STUDIO||path.resolve('Studio')
const outputs=[
['mouse','mouse',{},20],['side','side',{},20],['tap','type',{typing:1},36],['reach','keys',{typing:1},7],
['rest','keys',{},15],['high','far',{x:1,y:0},15],['low','far',{x:0,y:1},15],['click','mouse',{left:true},15],
['mid','keys',{x:1,y:1},15],['typing','keys',{typing:1},38]
]
async function test(){
  const code=await esbuild.build({entryPoints:['avatar-tests/desk-scene.js'],write:false,bundle:true})
  const browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-swiftshader','--use-angle=swiftshader']})
  try{
    const page=await browser.newPage({viewport:{width:1080,height:648}})
    page.on('pageerror',e=>console.log(e.stack))
    await page.route('**/*',r=>{
      const name=path.basename(r.request().url())
      if(name==='mouse.glb'||name==='cutaway.glb')return r.fulfill({path:path.join(root,name),contentType:'model/gltf-binary'})
      return r.fulfill({body:'<html></html>',contentType:'text/html'})
    })
    await page.goto('http://localhost/index.html')
    await page.addScriptTag({content:code.outputFiles[0].text})
    await page.evaluate(()=>window.setUp())
    for(const [name,...args] of outputs) {
      if(process.argv.length>2&&!process.argv.slice(2).includes(name))continue
      const png=await page.evaluate(a=>window.draw(...a),args)
      fs.writeFileSync('avatar-tests/desk-'+name+'.png',Buffer.from(png.split(',')[1],'base64'))
    }
  }finally{await browser.close()}
}
test().catch(e=>{console.error(e);process.exitCode=1})
