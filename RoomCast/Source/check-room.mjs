// Open a room file in the packaged studio and photograph it from every view,
// with a numbered card on each monitor. Usage: node check-room.mjs room.glb [folder]
import {start,view,importRoom,showCards} from './harness.mjs'
import fs from 'node:fs'
const [file,dir='readouts/room']=process.argv.slice(2)
if(!file){console.error('Usage: node check-room.mjs room.glb [folder]');process.exit(1)}
fs.mkdirSync(dir,{recursive:true})
const {page:p,close,errors}=await start()
try{
  const refusal=await importRoom(p,file)
  if(refusal)throw Error(refusal)
  await showCards(p)
  for(const name of ['front','face','across','keys','wide','room','orbit','head']){
    await view(p,name)
    await p.locator('#render').screenshot({path:dir+'/'+name+'.png'})
  }
  if(errors.length)throw Error(errors.join('\n'))
  console.log('PASS room imported, every screen mapped. Look at every picture in '+dir)
}catch(e){
  console.error('FAIL '+e.message)
  process.exitCode=1
}finally{await close()}
