// Test only. Exercise the shipped server with the Mac activity reader replaced
// by a deterministic subprocess fed from the test runner's stdin.
const cp=require('node:child_process'), path=require('node:path'), assert=require('node:assert/strict')
const resources=require("node:fs").realpathSync(path.resolve(process.argv[2],"RoomCast.app/Contents/Resources"))
const spawn=cp.spawn
cp.spawn=(command,args,options)=>{
  assert.equal(command,path.resolve(resources,'../MacOS/RoomCast'))
  if(args[0]==='--track')return spawn(command,args,options)
  assert.deepEqual(args,['--desk-activity'])
  const feed=spawn(path.resolve('readouts/activity-test'),args)
  process.stdin.pipe(feed.stdin)
  feed.stdin.on('error',()=>{})
  feed.once('close',()=>{process.stdin.unpipe(feed.stdin);process.stdout.write('closed\n')})
  process.stdout.write('opened\n')
  return feed
}
require(path.join(resources,'server.cjs'))
