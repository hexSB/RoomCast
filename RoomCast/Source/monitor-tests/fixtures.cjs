// Test double for the display helper. Input files are rendered by fixtures.mjs.
const {readFileSync} = require('node:fs')
const {join} = require('node:path')
const [directory, action, id] = process.argv.slice(2)
// Keep the file index stable, but return the external display first to
// catch callers assigning the laptop by list order instead of builtIn.
const screens = [
  {id:'101', name:'Retina · Test', builtIn:true, width:3456, height:2234},
  {id:'202', name:'External · Test', builtIn:false, width:2560, height:1440}
]
for(const d of screens)d.key='00000000-0000-0000-0000-000000000'+d.id
const index = screens.findIndex(screen => screen.id === id)

if (process.env.ROOMCAST_FIXTURE_DENIED === '1') {
  console.error('Screen recording permission denied')
  process.exitCode = 3
} else if (action === '--monitor-list') {
  console.log(JSON.stringify([...screens].reverse()))
} else if (directory && action === '--monitor-stream' && index >= 0) {
  const frames = [0, 1].map(i => {
    const jpeg = readFileSync(join(directory, index + '-' + i + '.jpg'))
    const header = Buffer.alloc(4)
    header.writeUInt32BE(jpeg.length)
    return Buffer.concat([header, jpeg])
  })
  const loseAfter = Number(process.env.ROOMCAST_FIXTURE_LOSS_AFTER)
  let sent = 0, stopped = false
  function stop() {
    if (stopped) return
    stopped = true
    clearInterval(timer)
    process.stdin.destroy()
  }
  function tick() {
    if (stopped || process.stdout.writableNeedDrain) return
    process.stdout.write(frames[sent++ % 2])
    if (sent === loseAfter) {
      console.error('Test display disconnected')
      process.exitCode = 5
      stop()
    }
  }
  const timer = setInterval(tick, process.env.TEST_RC_FULL_RATE === '1' ? 1000 / 15 : 125)
  process.stdout.on('error', stop)
  process.stdin.on('end', stop).on('close', stop).on('error', stop).resume()
  tick()
} else {
  console.error('Usage: node fixtures.cjs <directory> --monitor-list | --monitor-stream 101|202')
  process.exitCode = 64
}
