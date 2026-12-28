// Makes the synthetic webcam clips for benchmark.mjs. Run once from this folder: node webcam.mjs <folder>
import {createRequire} from 'node:module'
import fs from 'node:fs'
import path from 'node:path'
const {chromium}=createRequire(path.resolve('../Source/package.json'))('playwright')
const out=process.argv[2],frames=180
const browser=await chromium.launch({channel:'chrome'})
const page=await browser.newPage()
await page.goto('chrome://version')
await page.evaluate(fs.readFileSync('../Source/tracker-tests/fixture.js','utf8')+'\nObject.assign(window,{settings,draw,ctx})')
for(const hands of [false,true]){
  const file=fs.createWriteStream(path.join(out,hands?'hands.y4m':'face.y4m'))
  file.write('YUV4MPEG2 W640 H480 F30:1 Ip A1:1 C420mpeg2\n')
  for(let i=0;i<frames;i++){
    const data=await page.evaluate(({i,frames,hands})=>{
      const a=i/frames*Math.PI*2,{sin,cos}=Math
      Object.assign(settings,{visible:true,x:40*sin(a),turn:sin(a),lookUp:.6*sin(2*a),angle:.1*sin(a),speak:i%20<8,left:hands,right:hands,
        leftAt:{x:530+20*sin(3*a),y:237+30*cos(2*a)},rightAt:{x:110+20*cos(3*a),y:237+30*sin(2*a)},handTurn:.3*sin(2*a)})
      draw()
      const {data:d}=ctx.getImageData(0,0,640,480),w=640,h=480,o=new Uint8Array(w*h*1.5)
      for(let y=0;y<h;y++)for(let x=0;x<w;x++){
        const k=4*(y*w+x),r=d[k],g=d[k+1],b=d[k+2]
        o[y*w+x]=16+.257*r+.504*g+.098*b
        if(!(x&1)&&!(y&1)){const j=w*h+(y>>1)*(w>>1)+(x>>1);o[j]=128-.148*r-.291*g+.439*b;o[j+w*h/4]=128+.439*r-.368*g-.071*b}
      }
      let s='';for(let j=0;j<o.length;j+=8192)s+=String.fromCharCode(...o.subarray(j,j+8192))
      return btoa(s)
    },{i,frames,hands})
    file.write('FRAME\n');file.write(Buffer.from(data,'base64'))
  }
  await new Promise(done=>file.end(done))
}
await browser.close()
