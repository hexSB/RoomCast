import {makeRenderer} from './stage.js'
import {outputLink} from './link.js'
import {receiveMonitors} from './monitor-stream.js'

outputLink(document.getElementById('render'),async canvas=>{
  const room=await makeRenderer(canvas),screens=receiveMonitors()
  return {present:frame=>room.present(frame,screens(frame.feeds))}
})
