// Chair space in metres. Input contains only normalized activity, no key identity.
const {sin,cos,PI,max,min}=Math
const sat=x=>min(1,max(0,x)), mix=(a,b,t)=>a+(b-a)*t
const smooth=t=>t*t*(3-2*t)
const damp=(x,y,rate,dt)=>mix(x,y,1-Math.exp(-rate*dt))
const origin={x:.28,z:-.49,yaw:19*PI/180}

// Independent axes in the main workspace. Near the far corners, curve
// around the diagonal pad edge and the boom, keeping both axes monotonic.
function pointer(x,y){
  const u=2*x-1,v=2*y-1,far=max(0,-v),near=max(0,v),right=max(0,u)
  const corner=right*right*far*far
  let px=origin.x+.037*u+.005*u*u+.049*corner
  const z=origin.z+.026*v-.061*far*far-.012*near*near-.024*corner
  const edge=.462-(.181+.375*(z+.543))/.927
  // Smooth lower bound with a small positive gain all the way to the edge.
  const margin=px-edge
  if(margin<.008) px=edge+.008*Math.exp((margin-.008)/.008)
  return {x:px,z,yaw:origin.yaw-.132*u}
}

// Analytic critically damped response in metres. A long cursor jump takes
// a short reach, while small corrections retain their fine control. All axes
// share the same time scale, independent of the preview's frame rate.
function guideMouse(state,target,dt){
  const {mouse,velocity}=state
  while(dt>0){
    const step=min(dt,1/120)
    dt-=step
    const distance=Math.hypot(target.x-mouse.x,target.z-mouse.z)
    const rate=68/(1+13*distance),decay=Math.exp(-rate*step)
    for(const k of ['x','z','yaw']){
      const error=mouse[k]-target[k],v=velocity[k]
      const increment=(v+rate*error)*step
      const next=(error+increment)*decay
      const finished=next*error<=0||Math.abs(next)<1e-8
      velocity[k]=finished?0:(v-rate*increment)*decay
      mouse[k]=finished?target[k]:target[k]+next
    }
  }
}

// A short downstroke, momentary contact and longer release. Independently
// timed fingers allow overlapping strikes when the activity envelope is full.
function typist(side){
  const down=[-10,-10,-10,-10]
  let reach=0, slide=0, goalX=0,goalZ=0,reachGuide=0,slideGuide=0
  return {
    tap(index,t,j) {
      down[index]=t
      goalX=.006*sin(3.92*j+side)
      goalZ=.014*cos(2.173*j-side)
    },
    hand(t,dt,active) {
      const stroke=down.map(start=>{
        const a=t-start
        return smooth(sat(a/.044))*smooth(sat((.148-a)/.077))
      })
      const strike=max(...stroke)
      slideGuide=damp(slideGuide,goalX*active,32,dt)
      reachGuide=damp(reachGuide,goalZ*active,32,dt)
      slide=damp(slide,slideGuide,29,dt)
      reach=damp(reach,reachGuide,29,dt)
      const left=side<0
      const y=.825+.002*active-.003*strike+.00055*sin(t*2.14+side)
      const pitch=.032+.019*active-.011*strike
      const roll=side*(.038*(stroke[0]-stroke[3])+.012*active*sin(6*t+side))
      const spread=.032+.022*active
      return {
        x:(left?-.099:.064)+slide, y,
        z:(left?-.401:-.395)+reach+.004*(1-active),
        pitch,yaw:(left?-.275:.208)-slide*3.4,roll,spread,
        flex:stroke.map((amount,i)=>{
          const idle=[-.055,-.066,-.073,-.094][i]
          const hit=[-.094,-.096,-.113,-.135][i]
          return mix(idle+.074*active+.038*active*sin(13*t+i*1.8+side),hit,amount)
        }),
        curl:stroke.map(x=>.04+.116*x),
        grip:0,scroll:0
      }
    }
  }
}
function mouseHand(mouse,buttons,wheel,t){
  const u=(mouse.x-origin.x)/.068
  const yaw=.042-.27*u
  const left=buttons[0],right=buttons[1],click=max(left,right)
  const ca=cos(mouse.yaw),sa=sin(mouse.yaw)
  const cycle=sin(t*21)*wheel
  // Anchor the index over the left switch even as the wrist swivels.
  return {
    x:mouse.x-.014*ca-.041*sa+.032*cos(yaw)+.084*sin(yaw),
    z:mouse.z+.014*sa-.041*ca-.032*sin(yaw)+.084*cos(yaw)+.009*wheel,
    y:.8365-.0006*click+.00034*sin(t*1.93)+.002*wheel,
    pitch:.018-.004*click+.035*wheel, yaw,roll:.012*(left-right),spread:.022,
    flex:[-.104-.038*left+.217*wheel+.047*cycle,-.104-.031*right,-.242,-.36],
    curl:[.05+.049*left+.254*wheel+.112*cycle,.05+.044*right,.27,.41],
    grip:1,scroll:wheel
  }
}
function reachOver(mouse,keyboard,amount){
  const h={}
  for(const k of ['x','y','z','yaw','pitch','roll','spread','grip','scroll']) h[k]=mix(mouse[k],keyboard[k],amount)
  for(const k of ['flex','curl']) h[k]=mouse[k].map((v,i)=>mix(v,keyboard[k][i],amount))
  // Lift clear of the mouse shell and keys, passing a little closer to the body.
  const lift=4*amount*(1-amount)
  h.y+=.057*lift
  h.z+=.032*lift
  h.roll+=.112*lift
  h.pitch+=.081*lift
  return h
}

// Match the resting hands to both devices even when activity is disabled.
export function restingHands(t){
  return [typist(-1).hand(t,0,0),mouseHand(origin,[0,0],0,t)]
}

export function createDeskMotion(){
  let state
  return function update(pose,sample,dt,t) {
    const returning=!sample
    if(returning && (!state || (state.reach===0&&Math.hypot(state.mouse.x-origin.x,state.mouse.z-origin.z)<.00015))) {
      state=null
      return {pose,mouse:{...origin}}
    }
    if(returning)sample={}
    dt=min(.075,max(0,dt))
    const x=sat(sample.x??.5), y=sat(sample.y??.5)
    const typing=sat(sample.typing||0), scroll=sat(sample.scroll||0)
    state??={
      x,y,mouse:{...origin},velocity:{x:0,z:0,yaw:0},transfer:0,hands:[typist(-1),typist(1)],
      reach:0,active:0,keysUntil:-1,nextTap:-1,sequence:0,prevTyping:0,
      buttons:[0,0],heldUntil:[-1,-1],wheel:0
    }
    const a=state
    const fresh=typing>a.prevTyping+.06
    const sustained=typing>.25 && typing>=a.prevTyping-.003
    const moved=Math.hypot(x-a.x,y-a.y)>.003
    const pressing=sample.left||sample.right
    if(typing>.065 && (typing>.55||fresh||a.keysUntil>t)) a.keysUntil=t+.49
    if(returning||pressing||scroll>.08||(moved&&typing<.55&&!fresh)) a.keysUntil=-1
    a.x=x;a.y=y;a.prevTyping=typing
    const keys=t<a.keysUntil
    // Ease the physical transfer separately from the activity envelope so
    // a single keystroke and a continuous burst both get a complete reach.
    const speed=keys?4.6:-5.1
    // Integrate changes of direction instead of reversing the wrist instantly.
    const dv=a.transfer-speed
    a.transfer=damp(a.transfer,speed,42,dt)
    a.reach=sat(a.reach+speed*dt+dv*(1-Math.exp(-42*dt))/42)
    if(a.reach===0||a.reach===1)a.transfer=0
    const reach=smooth(a.reach)
    a.active=damp(a.active,typing>.07?1:0,typing>.07?21:6,dt)
    if((typing>.065&&t>=a.nextTap&&sustained) || (fresh&&t>a.nextTap-.034)){
      const j=a.sequence++
      const which=reach>.82&&[1,0,1,1,0,1,0,0,1][j%9]?1:0
      a.hands[which].tap([0,1,0,2,1,0,3,1,2,0,1][j%11],t,j)
      a.nextTap=t+.091+.018*sin(j*2.314)
    }
    const wave=sat(pose.rightHand?.confidence??(pose.rightHand?1:0))
    const target=pointer(x,y)
    const contact=(1-smooth(sat(reach*2)))*(1-smooth(sat(wave*3)))
    if(contact)guideMouse(a,target,dt*contact)
    else a.velocity.x=a.velocity.z=a.velocity.yaw=0
    for(let i=0;i<2;i++){
      if(i?sample.right:sample.left) a.heldUntil[i]=t+.075+.218*a.reach
      const held=t<a.heldUntil[i]&&reach<.16
      a.buttons[i]=damp(a.buttons[i],held?1:0,held?64:28,dt)
    }
    a.wheel=damp(a.wheel,scroll,26,dt)
    const left=a.hands[0].hand(t,dt,a.active)
    const right=reachOver(mouseHand(a.mouse,a.buttons,a.wheel,t),a.hands[1].hand(t,dt,a.active),reach)
    return {pose:{...pose,deskHands:[left,right]},mouse:{...a.mouse}}
  }
}
