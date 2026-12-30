// Runs a folder of clips through the Mac's native tracker and pose.js, without a camera.
import '../tracker/pose.js'
import {execFileSync,spawn} from 'node:child_process'
import {mkdtempSync,mkdirSync,readdirSync,rmSync,symlinkSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createInterface} from 'node:readline'
import {fileURLToPath} from 'node:url'

const [,,folder]=process.argv
if(!folder)throw Error('Usage: node tracker-tests/hands-bench.mjs <folder of videos>')
const source=fileURLToPath(new URL('..',import.meta.url)),work=mkdtempSync(join(tmpdir(),'hands-bench-'))
const W=640,H=360,FPS=30
try{
  mkdirSync(join(work,'Studio'))
  symlinkSync(join(source,'tracker'),join(work,'Studio/tracker'))
  execFileSync('clang++',['-std=c++17','-mmacosx-version-min=13.0','-O2','-fobjc-arc','-include','tracker-mac.h','-DtrackMain=main',
    'tracker.mm','tracker-net.mm','-x','objective-c++','../Windows/tracker.cpp','../Windows/tracker-gpu.cpp','-o',join(work,'track'),
    ...['Foundation','Metal','MetalPerformanceShaders','MetalPerformanceShadersGraph'].flatMap(f=>['-framework',f])],{cwd:source,stdio:'inherit'})
  const rows={}
  for(const clip of readdirSync(folder).filter(f=>/\.(mp4|mov|mkv|webm|ogv)$/i.test(f)).sort()){
    const video=spawn('ffmpeg',['-v','error','-i',join(folder,clip),'-vf',`fps=${FPS},scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H}`,'-f','rawvideo','-pix_fmt','rgba','-'],{stdio:['ignore','pipe','inherit']})
    const track=spawn(join(work,'track'),{stdio:['pipe','pipe','inherit']}),lines=createInterface({input:track.stdout})[Symbol.asyncIterator]()
    const mapper=createPoseMapper(),size=W*H*4,found=[0,0,0],last={},times=[]
    let data=Buffer.alloc(0),frames=0,lost=0,changes=0,before
    for await(const chunk of video.stdout){
      data=Buffer.concat([data,chunk])
      while(data.length>=size){
        const now=1000+Math.round(frames*1000/FPS),start=performance.now()
        track.stdin.write(Buffer.from(new Uint32Array([W,H,1,now]).buffer))
        track.stdin.write(data.subarray(0,size))
        const {value}=await lines.next()
        times.push(performance.now()-start)
        data=data.subarray(size)
        const {face,hands}=JSON.parse(value),pose=mapper.measure(face,hands,W,H,now)
        const seen=['leftHand','rightHand'].filter(k=>pose?.[k])
        found[seen.length]++
        for(const k of seen){
          const gap=frames-(last[k]??-99)
          if(gap>1&&gap<=16)lost++
          last[k]=frames
        }
        // One hand that stays close but moves to the other arm
        if(seen.length===1&&before&&before.k!==seen[0]&&Math.hypot(pose[seen[0]].x-before.x,pose[seen[0]].y-before.y)<.06)changes++
        before=seen.length===1?{k:seen[0],...pose[seen[0]]}:null
        frames++
      }
    }
    track.stdin.end()
    times.sort((a,b)=>a-b)
    rows[clip]={frames,'one hand %':+(100*found[1]/frames).toFixed(1),'two hands %':+(100*found[2]/frames).toFixed(1),'short losses':lost,
      'left/right changes':changes,'median ms':+times[frames>>1]?.toFixed(1),'95% ms':+times[Math.floor(frames*.95)]?.toFixed(1)}
  }
  console.table(rows)
}finally{rmSync(work,{recursive:true,force:true})}
