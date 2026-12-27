const esbuild=require('esbuild'),{chromium}=require('playwright'),fs=require('node:fs')
async function run(){
  await esbuild.build({entryPoints:['avatar-tests/scene.js'],bundle:true,outfile:'avatar-tests/bundle.js'})
  const browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-swiftshader','--use-angle=swiftshader']})
  try{
    const page=await browser.newPage({viewport:{width:1000,height:1100}})
    page.on('console',m=>console.log(m.text()))
    page.on('pageerror',e=>console.log(e.stack))
    await page.addScriptTag({path:'avatar-tests/bundle.js'})
    const views=process.argv.slice(2)
    for(const view of views.length?views:['face','angle','rear','side','wave','body']){
      const png=await page.evaluate(v=>window.draw(v),view)
      fs.writeFileSync('avatar-tests/'+view+'.png',Buffer.from(png.split(',')[1],'base64'))
    }
  }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1})
