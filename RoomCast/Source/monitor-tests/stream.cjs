// Drive the actual browser parser with arbitrary HTTP chunk boundaries.
// The fake decoder records the exact bytes it would have been asked to draw.
const {test}=require('node:test')
const assert=require('node:assert/strict')
const {buildSync}=require('esbuild')
const {runInNewContext}=require('node:vm')
const script=buildSync({entryPoints:['monitor-stream.js'],format:'iife',globalName:'api',bundle:true,write:false})
  .outputFiles[0].text
const header=n=>{const b=Buffer.alloc(4);b.writeUInt32BE(n);return b}
const packet=body=>Buffer.concat([header(body.length),body])
const jpeg=n=>Buffer.concat([Buffer.from([255,216]),Buffer.alloc(n,n%256),Buffer.from([255,217])])

async function parse(chunks){
  const frames=[],events=[]
  const ctx={drawImage(image){frames.push(image.bytes)}}
  const canvas={getContext:()=>ctx}
  const document={querySelector:()=>({content:'fixture'}),createElement:()=>canvas}
  const response={ok:true,headers:{get:()=>'10'},body:{getReader:()=>({
    read:async()=>chunks.length?{value:chunks.shift()}:{done:true}
  })}}
  const createImageBitmap=async blob=>({
    bytes:Buffer.from(await blob.arrayBuffer()),width:1440,height:810,close(){}
  })
  const {openMonitor}=runInNewContext(script+';api',{
    AbortController,Blob,document,createImageBitmap,setTimeout,clearTimeout,fetch:async()=>response
  })
  const code=await new Promise(resolve=>openMonitor('live/10',()=>events.push('ready'),resolve))
  return {frames,events,code,canvas}
}

test('coalesced and split frames survive buffer reuse and blank clears the canvas',async()=>{
  const frames=[jpeg(8),jpeg(170000),jpeg(170001),jpeg(20),jpeg(280000)]
  const data=Buffer.concat([...frames.map(packet),header(0),header(0xffffffff),packet(jpeg(1))])
  for(const size of [data.length,65536,937]){
    const chunks=[data.subarray(0,1)]
    for(let i=1;i<data.length;i+=size)chunks.push(data.subarray(i,i+size))
    const result=await parse(chunks)
    assert.deepEqual(result.frames,frames)
    assert.deepEqual(result.events,['ready'])
    assert.equal(result.code,6)
    assert.equal(result.canvas.width,1)
    assert.equal(result.canvas.height,1)
  }
})

test('rejects invalid markers and lengths on both assembly paths',async()=>{
  for(const bad of [header(3),header(8388609),packet(Buffer.from([255,216,0,0]))]){
    for(const chunks of [[bad],[bad.subarray(0,5),bad.subarray(5)]]){
      const {code,frames}=await parse(chunks)
      assert.equal(code,4)
      assert.deepEqual(frames,[])
    }
  }
})
