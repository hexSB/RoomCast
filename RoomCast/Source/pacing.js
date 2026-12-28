// Frames per second to draw, or 0 when nobody can see the room.
// The camera takes 30, so more only helps a preview the user is looking at.
export function drawRate({maxFPS,busy,linked,hidden,focused,call,video}){
  if(!linked&&hidden&&!call&&!video)return 0
  const cameraOnly=video&&!call&&(hidden||!focused)
  return busy&&!cameraOnly?maxFPS:Math.min(maxFPS,30)
}
