// Test only. Run the shipped server with the camera feeder built from native.m.
const cp=require('node:child_process'),path=require('node:path')
const resources=require('node:fs').realpathSync(path.resolve(process.argv[2],'RoomCast.app/Contents/Resources'))
const spawn=cp.spawn
cp.spawn=(command,args,options)=>{
  if(command==='/usr/bin/open'){process.stdout.write('open '+args[0]+'\n');return spawn('/usr/bin/true')}
  if(args[0]==='--track')return spawn(command,args,options)
  if(args[0]!=='--camera')throw new Error('Unexpected process')
  const feed=spawn(path.resolve('readouts/camera-test'),args,options)
  feed.once('close',code=>process.stdout.write('closed '+code+'\n'))
  return feed
}
require(path.join(resources,'server.cjs'))
