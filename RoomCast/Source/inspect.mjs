import {start,view} from './harness.mjs'
const {page:p,close,errors,outside}=await start()
try{
  const capture=async(file)=>{await p.waitForTimeout(300);await p.screenshot({path:'readouts/'+file+'.png'})}
  await capture('main')
  for(const v of ['front','face','across','keys','wide','room','orbit','head']){
    await view(p,v)
    await p.locator('#render').screenshot({path:'readouts/rt-'+v+'.png'})
  }
  await view(p,'front')
  await p.locator('#prefs').click();await capture('prefs')
  await p.keyboard.press('Escape')
  for(const [width,height] of [[750,530],[390,498]]){await p.setViewportSize({width,height});await capture('small'+width)}
  console.log(errors,outside)
}finally{await close()}
