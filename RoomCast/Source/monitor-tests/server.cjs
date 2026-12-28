// Runs the packaged server, replacing only the native display reader with
// synthetic JPEG streams. No fallback to a native capture command.
'use strict'
const cp=require('node:child_process'),path=require('node:path'),fs=require('node:fs')
const assert=require('node:assert/strict')
// Each session starts without the displays remembered by the real app or an earlier test.
const data=process.env.TEST_RC_DATA||fs.mkdtempSync(path.join(require('node:os').tmpdir(),'roomcast-data-'))
if(!process.env.TEST_RC_DATA)process.once('exit',()=>fs.rmSync(data,{recursive:true,force:true}))
process.env.ROOMCAST_DATA=data
const native=cp.spawn
const resources=process.env.TEST_RC_RESOURCES
assert(process.argv.includes('--equibop')&&resources&&process.env.TEST_RC_FIXTURES)
assert.match(process.env.ROOMCAST_EQUIBOP_WINDOW,/^[1-9][0-9]*$/)
assert.equal(process.env.ROOMCAST_EQUIBOP_WINDOW,process.env.TEST_RC_OWNER)
assert.equal(process.env.ROOMCAST_EQUIBOP_PID,process.env.TEST_RC_PID)
cp.spawn=(command,args,opts)=>{
  assert.equal(command,path.resolve(resources,'../MacOS/RoomCast'))
  if(args[0]==='--track')return native(command,args,opts)
  if(args[0]==='--desk-activity'){
    return native(process.execPath,['-e',`
      let t=0
      setInterval(()=>console.log(JSON.stringify({x:.53+.42*Math.sin(t+=.079),y:.5+.41*Math.cos(t),scroll:0,typing:0})),24)
      process.stdout.on('error',()=>process.exit(0))
    `],opts)
  }
  assert(['--monitor-list','--monitor-stream'].includes(args[0]))
  if(args[0]==='--monitor-stream'&&process.env.TEST_RC_STATE&&fs.existsSync(process.env.TEST_RC_STATE)){
    const mode=fs.readFileSync(process.env.TEST_RC_STATE,'utf8')
    opts.env={...process.env,ROOMCAST_FIXTURE_DENIED:mode==='denied'?'1':'0',
      ROOMCAST_FIXTURE_LOSS_AFTER:mode==='lost'?'12':'0'}
  }
  return native(process.execPath,[path.join(__dirname,'fixtures.cjs'),process.env.TEST_RC_FIXTURES,...args],opts)
}
require(path.join(resources,'server.cjs'))
