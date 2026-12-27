import {start,view} from './harness.mjs'
import assert from 'node:assert/strict'

const {page:p,c,close,errors}=await start({deskTest:true,width:1340,height:880})
try{
  const tab=await c.newPage()
  await tab.setViewportSize({width:1280,height:720})
  await tab.setContent('<title>RoomCast generated source</title><body style="background:black">')
  await p.bringToFront()
  const samples={}
  const snap=async name=>{
    await p.waitForTimeout(960)
    const png=await p.locator('#render').screenshot({path:'readouts/'+name+'.png'})
    // Sample the cheek and desktop, outside the monitor itself.
    samples[name]=await p.evaluate(async bytes=>{
      const img=await createImageBitmap(new Blob([bytes],{type:'image/png'}))
      const canvas=document.createElement('canvas')
      canvas.width=490;canvas.height=276
      const ctx=canvas.getContext('2d',{willReadFrequently:true})
      ctx.drawImage(img,0,0,490,276)
      img.close()
      return [[239,126],[365,242]].map(([x,y])=>{
        const {data}=ctx.getImageData(x,y,12,12)
        return [0,1,2].map(k=>data.filter((_,i)=>i%4===k).reduce((a,b)=>a+b)/144)
      })
    },new Uint8Array(png))
  }
  const color=async value=>tab.evaluate(v=>document.body.style.background=v,value)
  await p.click('#prefs')
  await p.uncheck('#demo')
  assert(!await p.isChecked('#darkRoom'))
  await p.click('#dismiss')
  await snap('day')
  await p.click('#prefs')
  await p.check('#darkRoom')
  await p.click('#dismiss')
  await snap('art')
  await p.click('#desk')
  const source=p.locator('[data-screen="1"] .source')
  await source.click()
  await p.waitForSelector('[data-screen="1"][data-mode="preview"]')
  await p.click('#deskDismiss')
  await snap('private')
  await p.click('#desk')
  await source.click()
  await p.click('#deskDismiss')
  await snap('black')
  await color('white')
  await snap('white')
  await color('#278aff')
  await snap('blue')
  for(const i of [0,1]){
    const {black,white,blue,day,art}=samples
    console.log(i?'Desk':'Face',{black:black[i],white:white[i],blue:blue[i]})
    assert(art[i].every((v,k)=>Math.abs(v-samples.private[i][k])<8))
    assert(white[i][0]>black[i][0]+50)
    assert(blue[i][2]-black[i][2]>blue[i][0]-black[i][0]+35)
    assert(day[i][0]>black[i][0]+45)
  }
  await view(p,'across')
  await snap('deskBlue')
  await color('white')
  await snap('deskWhite')
  await view(p,'head')
  await snap('headWhite')
  await view(p,'orbit')
  await snap('orbitWhite')
  assert.deepEqual(errors,[])
}finally{await close()}
