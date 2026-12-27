import * as T from 'three'

// Meter only the source actually bound to the glass. Average in linear light,
// including the black bars around windows that don't fill the panel.
export function monitorLight(scene,panel,power,wallpaper){
  const light=new T.SpotLight(0xffffff,power,1.85,1.48,.77,1.35)
  const normal=panel.getWorldDirection(new T.Vector3())
  light.position.copy(panel.position).addScaledVector(normal,.045)
  light.target.position.copy(panel.position).add(normal)
  light.visible=false
  scene.add(light,light.target)
  const target=new T.Color(),fallback=new T.Color(wallpaper)
  const canvas=document.createElement('canvas')
  canvas.width=32;canvas.height=18
  const ctx=canvas.getContext('2d',{willReadFrequently:true})
  const pixel=new T.Color()
  let previous=null,next=0,version=-1,lastMap=null
  function update(enabled,video,t,dt){
    light.visible=enabled
    if(!enabled){previous=lastMap=null;return}
    const texture=panel.visible?video.material.map:null
    const source=texture?.image??null
    if(!source){lastMap=null;target.copy(fallback)}
    else if(previous!==source||t>=next){
      next=t+.1
      // Native canvases advance only on decoded frames. Preserve the sample
      // clock and keep smoothing even when there are only heartbeats.
      if(texture!==lastMap||!texture.isCanvasTexture||texture.version!==version){
        lastMap=texture
        version=texture.version
        ctx.drawImage(source,0,0,32,18)
        const {data}=ctx.getImageData(0,0,32,18)
        target.setRGB(0,0,0)
        for(let i=0;i<data.length;i+=4){
          target.add(pixel.setRGB(data[i]/255,data[i+1]/255,data[i+2]/255,T.SRGBColorSpace))
        }
        target.multiplyScalar(video.scale.x*video.scale.y/(32*18))
      }
    }
    // Clear withdrawn feeds immediately. Smooth changes within a live feed.
    light.color.lerp(target,previous===source&&source?1-Math.exp(-dt*9):1)
    previous=source
  }
  return {light,panel,update}
}

// Longitude wraps from 1 to 0 across the mirrors behind the seat. Pass the
// short UV deltas to the sampler so the seam uses the same mip as its neighbors.
export const sampleRoomGLSL=`
  vec4 sampleRoom(vec3 ray,vec2 flatUV){
    if(!head)return texture2D(roomMap,flatUV);
    vec3 d=normalize(ray);
    vec2 uv=vec2(atan(d.x,-d.z)*0.15915494309,asin(clamp(d.y,-1.,1.))*0.31830988618)+.5;
    vec2 dx=dFdx(uv),dy=dFdy(uv);
    dx.x-=round(dx.x);
    dy.x-=round(dy.x);
    return textureGrad(roomMap,uv,dx,dy);
  }
`

// Reproject the same baked room image onto the workstation depth mesh.
// Distance falloff stays anchored to the desk even during Head POV turns.
export function nightDesk(meters){
  const uniforms={roomMap:{value:null},head:{value:false}}
  meters.forEach(({light,panel},i)=>{
    uniforms['local'+i]={value:panel.matrixWorld.clone().invert()}
    uniforms['panel'+i]={value:light.position}
    uniforms['tint'+i]={value:light.color}
  })
  return new T.ShaderMaterial({
    side:T.DoubleSide,uniforms,
    vertexShader:`
      varying vec4 clip;
      varying vec3 world;
      void main(){
        world=position;
        clip=projectionMatrix*modelViewMatrix*vec4(position,1.);
        gl_Position=clip;
      }`,
    fragmentShader:`
      varying vec4 clip;
      varying vec3 world;
      uniform sampler2D roomMap;
      uniform bool head;
      ${sampleRoomGLSL}
      uniform vec3 panel0,panel1,tint0,tint1;
      uniform mat4 local0,local1;
      bool glass(vec3 p,vec2 size){
        return abs(p.z)<.003 && all(lessThan(abs(p.xy),size));
      }
      float spill(vec3 delta){
        return smoothstep(-.21,.15,delta.z)/(1.+6.*dot(delta,delta));
      }
      void main(){
        vec2 uv=clip.xy/clip.w*.5+.5;
        vec3 base=sampleRoom(world-cameraPosition,uv).rgb;
        vec3 light=vec3(.028,.043,.09)+.65*tint0*spill(world-panel0)+1.5*tint1*spill(world-panel1);
        // Preserve the self-lit wallpaper when no live plane covers it.
        if(glass((local0*vec4(world,1.)).xyz,vec2(.17,.105)) ||
           glass((local1*vec4(world,1.)).xyz,vec2(.292,.16425)))light=vec3(1.);
        gl_FragColor=vec4(base*light,1.);
        #include <colorspace_fragment>
      }`
  })
}
