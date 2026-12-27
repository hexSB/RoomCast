import seat from './seat.json'

export {seat}

// The Blender panorama, desk depth and live panels share this optical center.
// Keep pitch independent of yaw so panning across the desk never bobs the view.
export function lookFromDesk(camera,{yaw,pitch,roll},tilt=0){
  let elevation=seat.pitch+pitch+tilt
  if(elevation<-.8)elevation=-.8+.21*Math.tanh((elevation+.8)/.21)
  camera.rotation.set(elevation,seat.yaw+yaw,roll,'YXZ')
}
