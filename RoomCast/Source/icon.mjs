import fs from 'node:fs'
import {chromium} from 'playwright'
const browser=await chromium.launch({headless:true,channel:'chrome'})
const set='readouts/RoomCast.iconset'
fs.mkdirSync(set,{recursive:true})
const page=await browser.newPage({viewport:{width:1024,height:1024}})
const svg=fs.readFileSync('mark.svg','utf8')
await page.setContent('<style>body{width:100vw;height:100vh;margin:0;display:grid;place-items:center}main{width:83vw;height:83vw;background:radial-gradient(circle at 54% 20%,#324344,#182827 48%,#101518);border-radius:23%;display:grid;place-items:center;box-shadow:0 .95vw 4vw #0004,inset 0 1.15vw 1vw #ffffff0f,inset 0 -.64vw 1vw #0005}svg{width:60vw;filter:drop-shadow(0 1.6vw 1.3vw #0912184f)}</style><main>'+svg+'</main>')
for(const n of [16,32,128,256,512])for(const scale of [1,2]){
  await page.setViewportSize({width:n*scale,height:n*scale})
  await page.screenshot({path:set+'/icon_'+n+'x'+n+(scale===2?'@2x':'')+'.png',omitBackground:true})
}
await browser.close()
