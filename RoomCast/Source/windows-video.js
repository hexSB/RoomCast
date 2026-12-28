// The Windows app: turn the drawn room into camera pictures on the GPU and leave them in memory shared with RoomCast.exe.
const width=1920,height=1080,fps=30,size=width*height*1.5 // Matches Windows/camera.h.
const vertex=`#version 300 es
void main(){gl_Position=vec4(ivec2(gl_VertexID&1,gl_VertexID>>1)*4-1,0,1);}`
// Each output pixel holds four bytes of an I420 picture, top row first.
// BT.709 is what Edge and OBS assume for an HD webcam. Chroma is centred between its four pixels.
const fragment=`#version 300 es
precision highp float;
uniform sampler2D room;
out vec4 bytes;
const vec2 camera=vec2(${width},${height});
// Averages a square of the camera picture, whatever size the room was drawn at.
vec3 area(vec2 at,float side){
  vec2 size=vec2(textureSize(room,0)),span=side*size/camera;
  vec2 d=max(min(span*.5-.5,span*.25),0.)/size,uv=vec2(at.x,camera.y-at.y)/camera;
  return .25*(texture(room,uv+d)+texture(room,uv-d)+texture(room,uv+vec2(d.x,-d.y))+texture(room,uv+vec2(-d.x,d.y))).rgb;
}
void main(){
  ivec2 p=ivec2(gl_FragCoord.xy);
  int row=p.y-${height},half_=${width/8},rows=${height/4};
  vec4 weights=vec4(.2126,.7152,.0722,0)*219./255.+vec4(0,0,0,16./255.);
  if(row>=0)weights=vec4(row<rows?vec3(-.114572,-.385428,.5):vec3(.5,-.454153,-.045847),0)*224./255.+vec4(0,0,0,128./255.);
  vec4 four;
  for(int i=0;i<4;i++){
    vec3 c=row<0?area(vec2(p.x*4+i,p.y)+.5,1.):area(vec2((p.x%half_)*4+i,(row%rows)*2+p.x/half_)*2.+1.,2.);
    four[i]=dot(vec4(c,1),weights);
  }
  bytes=four;
}`
function makeReader(canvas){
  const gl=canvas.getContext('webgl2'),program=gl.createProgram()
  for(const [type,source] of [[gl.VERTEX_SHADER,vertex],[gl.FRAGMENT_SHADER,fragment]]){
    const shader=gl.createShader(type)
    gl.shaderSource(shader,source);gl.compileShader(shader);gl.attachShader(program,shader)
  }
  gl.linkProgram(program)
  if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error('Camera shader failed. '+gl.getAttachedShaders(program).map(s=>gl.getShaderInfoLog(s)).join(''))
  const room=gl.createTexture(),packed=gl.createTexture(),target=gl.createFramebuffer(),jobs=[]
  const free=Array.from({length:3},()=>{
    const buffer=gl.createBuffer()
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER,buffer)
    gl.bufferData(gl.PIXEL_PACK_BUFFER,size,gl.STREAM_READ)
    return buffer
  })
  gl.bindBuffer(gl.PIXEL_PACK_BUFFER,null)
  let drawn=''
  return {
    // The renderer caches what it set, so put everything back. These queries never wait for the GPU.
    capture(){
      if(!free.length||gl.isContextLost())return false
      const unit=gl.getParameter(gl.ACTIVE_TEXTURE)
      gl.activeTexture(gl.TEXTURE0)
      const before=gl.getParameter(gl.TEXTURE_BINDING_2D),oldProgram=gl.getParameter(gl.CURRENT_PROGRAM),array=gl.getParameter(gl.VERTEX_ARRAY_BINDING)
      const on=[gl.BLEND,gl.CULL_FACE,gl.SCISSOR_TEST,gl.STENCIL_TEST].filter(k=>gl.isEnabled(k))
      gl.bindTexture(gl.TEXTURE_2D,room)
      if(drawn!==canvas.width+'x'+canvas.height){
        drawn=canvas.width+'x'+canvas.height
        gl.texImage2D(gl.TEXTURE_2D,0,gl.RGB8,canvas.width,canvas.height,0,gl.RGB,gl.UNSIGNED_BYTE,null)
        for(const [k,v] of [[gl.TEXTURE_MIN_FILTER,gl.LINEAR],[gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE],[gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE]])gl.texParameteri(gl.TEXTURE_2D,k,v)
        gl.bindTexture(gl.TEXTURE_2D,packed)
        gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,width/4,height*1.5,0,gl.RGBA,gl.UNSIGNED_BYTE,null)
        gl.bindFramebuffer(gl.FRAMEBUFFER,target)
        gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,packed,0)
        gl.bindFramebuffer(gl.FRAMEBUFFER,null)
        gl.bindTexture(gl.TEXTURE_2D,room)
      }
      gl.copyTexSubImage2D(gl.TEXTURE_2D,0,0,0,0,0,canvas.width,canvas.height)
      on.forEach(k=>gl.disable(k))
      gl.bindFramebuffer(gl.FRAMEBUFFER,target)
      gl.viewport(0,0,width/4,height*1.5)
      gl.useProgram(program)
      gl.bindVertexArray(null)
      gl.drawArrays(gl.TRIANGLES,0,3)
      const buffer=free.pop()
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER,buffer)
      gl.readPixels(0,0,width/4,height*1.5,gl.RGBA,gl.UNSIGNED_BYTE,0)
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER,null)
      jobs.push({buffer,sync:gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0)})
      gl.flush()
      gl.bindFramebuffer(gl.FRAMEBUFFER,null)
      gl.viewport(0,0,canvas.width,canvas.height)
      gl.useProgram(oldProgram)
      gl.bindVertexArray(array)
      gl.bindTexture(gl.TEXTURE_2D,before)
      gl.activeTexture(unit)
      on.forEach(k=>gl.enable(k))
      return true
    },
    // Calls use(copy) once for every finished picture, oldest first. True while some are still on the GPU.
    collect(use){
      while(jobs.length&&gl.getSyncParameter(jobs[0].sync,gl.SYNC_STATUS)===gl.SIGNALED){
        const {buffer,sync}=jobs.shift()
        gl.deleteSync(sync)
        use(into=>{
          gl.bindBuffer(gl.PIXEL_PACK_BUFFER,buffer)
          gl.getBufferSubData(gl.PIXEL_PACK_BUFFER,0,into)
          gl.bindBuffer(gl.PIXEL_PACK_BUFFER,null)
        })
        free.push(buffer)
      }
      return jobs.length>0&&!gl.isContextLost()
    }
  }
}
export function makeWindowsVideo(canvas,onState){
  const host=window.chrome.webview
  let run=null,reader=null,memory=null,waiting=0,polling=false
  function stop(state='off'){
    if(!run)return
    run=null
    host.postMessage({type:'camera-stop'})
    if(memory)host.releaseBuffer(memory)
    memory=null
    onState(state)
  }
  host.addEventListener('sharedbufferreceived',e=>{
    if(e.additionalData?.name!=='camera')return
    if(memory)host.releaseBuffer(memory)
    memory=e.getBuffer()
  })
  host.addEventListener('message',({data})=>{
    if(data.type==='camera-watch'&&run)run.watched=data.on
    // Every start gets one answer. Only the last one counts.
    if(data.type!=='camera-state'||--waiting||!run)return
    if(data.state!=='live')return stop(data.state)
    try{reader??=makeReader(canvas)}catch(e){console.error(e);return stop('failed')}
    run.live=true
    onState('live')
  })
  function deliver(copy){
    if(!run?.live)return
    // One byte per slot stays 1 until RoomCast.exe has copied the picture.
    const slots=2,flags=new Uint8Array(memory,slots*size),slot=flags.indexOf(0)
    if(slot<0)return
    copy(new Uint8Array(memory,slot*size,size))
    flags[slot]=1
    host.postMessage({type:'camera-frame',slot})
  }
  function poll(){polling=reader.collect(deliver);if(polling)setTimeout(poll,2)}
  return {
    start(){
      if(run)return
      run={due:0}
      waiting++
      onState('starting')
      host.postMessage({type:'camera-start'})
    },
    stop,
    // Call right after drawing, before the WebGL buffer is cleared. Nobody watching means nothing to do.
    frame(now){
      if(!run?.live||!run.watched||now<run.due-4)return
      if(!reader.capture())return
      run.due=Math.max(run.due+1000/fps,now)
      if(!polling){polling=true;setTimeout(poll,2)}
    },
    get on(){return !!run}
  }
}
