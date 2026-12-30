// Exercise the packaged launch capability and loopback server. Replace
// Chrome launch and native executables so no real display can be opened.
const cp=require('node:child_process'),path=require('node:path'),http=require('node:http')
const assert=require('node:assert/strict')
const spawn=cp.spawn,listen=http.Server.prototype.listen
http.Server.prototype.listen=function(port,...args){return listen.call(this,0,...args)}
cp.spawn=(exe,args,options)=>{
  if(args.at(-1).startsWith('--app=')){
    process.stdout.write(args.at(-1).slice(6)+'\n')
    return {on(){},unref(){}}
  }
  assert(['--monitor-list','--studio-display'].includes(args[0]))
  if(args[0]==='--studio-display'){
    assert.equal(args[2],'00000000-0000-0000-0000-000000000'+args[1])
    args[0]='--monitor-stream'
  }
  return spawn(process.execPath,[path.resolve('monitor-tests/fixtures.cjs'),path.resolve('../Equibop/Checks/Displays'),...args],options)
}
require(path.resolve('../RoomCast.app/Contents/Resources/server.cjs'))
