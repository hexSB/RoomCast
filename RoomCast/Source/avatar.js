import * as THREE from 'three'
import {restingHands} from './arm-motion.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

// Metres in chair space. Local -Z is forward. Profiles run from bottom to top.
const {sin, cos, PI, abs, pow, sqrt} = Math, TAU = 2*PI
const V = (x=0,y=0,z=0) => new THREE.Vector3(x,y,z)
const C = hex => new THREE.Color(hex)
const clamp = THREE.MathUtils.clamp, mix = THREE.MathUtils.lerp
const ease = (a,b,x) => { const t=clamp((x-a)/(b-a),0,1); return t*t*(3-2*t) }
const spow = (x,n) => Math.sign(x)*pow(abs(x),n)
function spline(rows, t) {
  const last = rows.length-1, u=clamp(t,0,1)*last, k=Math.min(last-1, Math.floor(u)), f=u-k
  const a=rows[Math.max(k-1,0)], b=rows[k], c=rows[k+1], d=rows[Math.min(k+2,last)]
  return b.map((x,i)=>x+f*.5*((c[i]-a[i])+f*((2*a[i]-5*x+4*c[i]-d[i])+f*(3*(x-c[i])+d[i]-a[i]))))
}
function group(parent,name,x=0,y=0,z=0) {
  const o = new THREE.Group()
  o.name=name; o.position.set(x,y,z)
  parent?.add(o)
  return o
}
function material(color,roughness=.73,metalness=0,extra={}) {
  return new THREE.MeshStandardMaterial({color, roughness, metalness, ...extra})
}
function mesh(parent,g,m,x=0,y=0,z=0) {
  const o=new THREE.Mesh(g,m)
  o.position.set(x,y,z); o.castShadow=true; o.receiveShadow=true
  parent.add(o)
  return o
}
function oval(parent,m,x,y,z,a,b,c,n=24) {
  const o=mesh(parent,new THREE.SphereGeometry(1,n,Math.ceil(n*.67)),m,x,y,z)
  o.scale.set(a,b,c)
  return o
}
// Indexed surfaces with a closed circumferential seam, also used by the
// expression rig and the bent sleeves. Normals are shared across that seam.
function surface(parent,m,n,h,fn,closed=true,flip=false) {
  const g=new THREE.BufferGeometry(), w=closed?n:n+1, count=w*(h+1)
  const pos = new THREE.BufferAttribute(new Float32Array(3*count),3)
  const col = m.vertexColors ? new THREE.BufferAttribute(new Float32Array(3*count),3) : null
  g.setAttribute('position',pos)
  if(col) g.setAttribute('color',col)
  const idx=[]
  for(let i=0;i<h;i++) for(let j=0;j<n;j++){
    const a=w*i+j, b=w*i+(j+1)%w
    if(flip) idx.push(a,b,a+w, b,b+w,a+w)
    else idx.push(a,a+w,b, b,a+w,b+w)
  }
  g.setIndex(idx)
  const o=mesh(parent,g,m)
  o.reshape = f=>{
    let k=0
    for(let i=0;i<=h;i++) for(let j=0;j<w;j++){
      const [x,y,z,c]=f(j/n,i/h,i,j)
      pos.setXYZ(k,x,y,z)
      if(col && c) col.setXYZ(k,c.r,c.g,c.b)
      k++
    }
    pos.needsUpdate=true
    if(col) col.needsUpdate=true
    g.computeVertexNormals()
    // The two pinched corners of a projected patch belong to zero-area
    // triangles. Extend the adjacent normal to keep GLB normals unit length.
    if(!closed){
      const normal=g.attributes.normal
      normal.copyAt(0,normal,1)
      normal.copyAt(count-1,normal,count-2)
    }
    g.boundingBox=null; g.boundingSphere=null
  }
  if(fn) o.reshape(fn)
  return o
}
function lathe(parent,m,rows,n=40,power=1,modify,res=2) {
  rows=rows.map(([y,a,b,z=0,x=0])=>[y,a,b,z,x])
  return surface(parent,m,n,(rows.length-1)*res,(u,v)=>{
    const [y,rx,rz,z=0,x=0] = spline(rows,v)
    const X=x+rx*spow(sin(TAU*u),power), Z=z-rz*spow(cos(TAU*u),power)
    return modify?modify(X,y,Z,TAU*u,v):[X,y,Z]
  })
}
// Cross section's a-axis points along ref. b-axis is perpendicular to both
// path and a. Parallel transport prevents twists around sharp bends.
function sweepFn(rows,ref) {
  let prev=-1, c, a, b, rw, rh, tangent
  return (u,v)=>{
    if(v!==prev){
      const p=spline(rows,v), t=V(...spline(rows,v+.002)).sub(V(...spline(rows,v-.002))).normalize()
      c=V(...p); rw=p[3]; rh=p[4]??rw
      if(tangent) a.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(tangent,t))
      else a=ref.clone().addScaledVector(t,-ref.dot(t)).normalize()
      tangent=t
      b=V().crossVectors(t,a)
      prev=v
    }
    const x=rw*cos(TAU*u), y=rh*sin(TAU*u)
    return [c.x+a.x*x+b.x*y, c.y+a.y*x+b.y*y, c.z+a.z*x+b.z*y]
  }
}
function sweep(parent,m,rows,ref=V(0,0,1),n=14,res=4) {
  return surface(parent,m,n,(rows.length-1)*res,sweepFn(rows,ref),true,true)
}
function cord(parent,m,r,points,segments=18) {
  const path=new THREE.CatmullRomCurve3(points.map(p=>V(...p)))
  return mesh(parent,new THREE.TubeGeometry(path,segments,r,8,false),m)
}
// Bake rigid details by finish. The skeletal pivots are kept editable for GLB.
function batch(parent){
  // Preserve the material response, packing solid paint into vertex colours
  // for nearby finishes so small rigid details can share one draw call.
  const matte=material(0xffffff,.9,0,{vertexColors:true})
  const satin=material(0xffffff,.65,0,{vertexColors:true})
  const groups=new Map()
  for(const child of [...parent.children]){
    if(!child.isMesh || child.userData.flexible) continue
    let mat=child.material
    if(!mat.vertexColors && !mat.emissive.getHex() && mat.metalness===0 && mat.roughness>.48){
      const g=child.geometry, col=new THREE.BufferAttribute(new Float32Array(g.attributes.position.count*3),3)
      for(let i=0;i<col.count;i++) col.setXYZ(i,mat.color.r,mat.color.g,mat.color.b)
      g.setAttribute('color',col)
      child.material=mat=mat.roughness<.78?satin:matte
    }
    if(!groups.has(mat)) groups.set(mat,[])
    groups.get(mat).push(child)
  }
  for(const [m,list] of groups) if(list.length>1){
    const data=list.map(o=>{
      o.updateMatrix()
      o.geometry.applyMatrix4(o.matrix)
      o.geometry.deleteAttribute('uv')
      parent.remove(o)
      return o.geometry
    })
    mesh(parent,mergeGeometries(data),m)
    data.forEach(g=>g.dispose())
  }
}
function makeFinishes(){
  return {
    skin:material(0xd48b63,.75), face:material(0xffffff,.78,0,{vertexColors:true}),
    blush:material(0xaf6248), freckles:material(0xaa553d), lip:material(0x933f3c),
    mouth:material(0x4c212b), tongue:material(0xe87870), ivory:material(0xfff6e7,.5),
    ink:material(0x21141b,.6), brown:material(0x77432a,.43), pupil:material(0x1d111b,.45),
    glint:material(0xffffff,.26,0,{emissive:0xfff5eb,emissiveIntensity:.67}),
    hair:material(0x30212b,.61), wave:material(0x392732,.62), tuft:material(0x412d35,.62),
    pad:material(0x191d2c,.89), band:material(0x2b3241,.57), cup:material(0x3c4656,.37,.18),
    steel:material(0xa9b2bc,.31,.48), brass:material(0xe6aa5c,.39,.28),
    mint:material(0x94f9dd,.44,.12,{emissive:0x48e7d1,emissiveIntensity:.35}),
    knit:material(0x429b92,.94), rib:material(0x357e79,.96), seam:material(0x33766e,.98),
    fold:material(0x499f95,.97), lining:material(0x235955), strings:material(0xffe8c3,.9),
    jean:material(0x363949,.94), jeanRib:material(0x292c3b,.95), laces:material(0xfff5e8),
    sole:material(0xe8d8bd), gum:material(0xb16c44), suede:material(0x437b77,.98)
  }
}
const skull=[
  [-.192,.001,.001,-.057],[-.185,.052,.065,-.052],[-.168,.091,.102,-.034],
  [-.143,.123,.127,-.02],[-.11,.147,.146,-.011],[-.075,.162,.158,-.006],
  [-.04,.171,.163,0],[0,.175,.165,.002],[.05,.179,.169,.003],
  [.1,.166,.16,.006],[.149,.131,.133,.007],[.187,.075,.079,.01],[.202,.001,.001,.01]
]
// Face attachments sample the same surface as the skin. A small lookup table
// replaces inverse spline solves when changing the eyelid and mouth curves.
const samples=Array.from({length:401},(_,i)=>spline(skull,i/400))
const bell=(x,y,w,h)=>Math.exp(-(x*x/(w*w)+y*y/(h*h)))
function facialDepth(x,y) {
  const cheek=bell(abs(x)-.097,y+.062,.048,.04)
  const eye=bell(abs(x)-.069,y+.016,.04,.029)
  const bridge=bell(x,y+.037,.016,.037), nose=bell(x,y+.061,.020,.014)
  return -.009*cheek+.004*eye-.009*bridge-.017*nose-.004*bell(x,y+.104,.055,.028)
}
function front(x,y){
  let lo=0, hi=samples.length-1
  while(hi-lo>1){
    const k=(lo+hi)>>1
    if(samples[k][0]<y) lo=k
    else hi=k
  }
  const a=samples[lo], b=samples[hi], u=clamp((y-a[0])/(b[0]-a[0]),0,1)
  const rx=mix(a[1],b[1],u), rz=mix(a[2],b[2],u)
  return mix(a[3],b[3],u)-rz*pow(Math.max(0,1-pow(abs(x)/rx,2.35)),1/2.35)+facialDepth(x,y)
}
function sculptFace(head,m) {
  const color=C(0xdf956c), cheek=C(0xe35f53), shade=C(0xab573e)
  surface(head,m.face,116,78,(u,v)=>{
    const [y,a,b,c]=spline(skull,v), theta=u*TAU-.57*sin(TAU*u)
    const x=a*spow(sin(theta),2/2.35), z=c-b*spow(cos(theta),2/2.35)
    const weight=ease(0,.5,cos(theta))
    const warmth=.68*bell(abs(x)-.103,y+.064,.046,.025)+.34*bell(x,y+.061,.024,.018)
    const ao=.45*bell(abs(x)-.068,y+.016,.045,.035)+.35*bell(x,y+.072,.016,.007)+.42*ease(.03,.11,y)
    const col=color.clone().lerp(cheek,weight*warmth).lerp(shade,weight*ao+.27*ease(-.125,-.19,y))
    return [x,y,z+weight*facialDepth(x,y),col]
  })
  for(const s of [-1,1]){
    oval(head,m.skin,.165*s,-.043,0,.032,.058,.038)
    for(const [xx,y,r] of [[.086,-.063,.002],[.101,-.07,.0025],[.113,-.056,.0019],[.078,-.075,.0015]]){
      const x=s*xx, yy=y+s*.001
      oval(head,m.freckles,x,yy,front(x,yy)-.0007,r,r,r,10)
    }
  }
}
// Expression patches are projected onto the face, so closing the eyes keeps
// the lashes and highlights attached even when seen in profile.
function expression(head,m) {
  const patch=(mat,n=24,h=9)=>{
    const p=surface(head,mat,n,h,null,false)
    p.userData.flexible=true
    return p
  }
  function paint(p,x0,w,y,radius,d,shape=.5) {
    p.reshape((u,v)=>{
      const t=-cos(u*PI),x=x0+w*t
      const Y=y(t)+(2*v-1)*radius*pow(Math.max(0,1-t*t),shape)
      const dome=Y>-.057?Math.max(0,1-((abs(x)-.068)/.036)**2-((Y+.017)/.032)**2):0
      return [x,Y,front(x,Y)-d-.005*dome]
    })
  }
  const eyes=[-1,1].map(s=>{
    const white=patch(m.ivory,30,10), iris=patch(m.brown), pupil=patch(m.pupil),
      sparkle=patch(m.glint,12,3), glimmer=patch(m.glint,10,3), lid=patch(m.ink,28,3), brow=patch(m.hair,20,5)
    const cx=s*.068, cy=-.017
    let prevB=-1, prevE=-1
    return (blink,b)=>{
      const e=clamp(1-blink,.001,1)
      if(e!==prevE){
        white.visible=iris.visible=pupil.visible=sparkle.visible=glimmer.visible=e>.06
        const y=cy-.0018*(1-e)
        const base=t=>y+.005*(1-t*t)*(1-e)+s*t*.002
        paint(white,cx,.035,base,.031*e,.0018,.56)
        const x=cx-s*.003
        paint(iris,x,.026,t=>base(t*.75),.029*e,.0029)
        paint(pupil,x,.0208,t=>base(t*.61)+.0035*e,.023*e,.0041)
        paint(sparkle,x+.008,.006,()=>y+.012*e,.006*e,.0054)
        paint(glimmer,x-.009,.0025,()=>y-.01*e,.0025*e,.0054)
        paint(lid,cx,.037,t=>base(t)+.030*e*pow(1-t*t,.59),.0033,.0054,.45)
        prevE=e
      }
      if(b!==prevB) {
        paint(brow,cx,.039,t=>.037+.015*b+.008*(1-t*t)-.003*s*t,.0068,.002,.67)
        prevB=b
      }
    }
  })
  const mouth=patch(m.mouth,32,8), teeth=patch(m.ivory,28,4), tongue=patch(m.tongue,24,4), lips=patch(m.lip,32,4)
  let prevO=-1,prevS=-1
  return (l,r,o,s,b)=>{
    eyes[0](l,b); eyes[1](r,b)
    if(prevO===o && prevS===s) return
    const w=.039+.017*s-.008*o
    const top=t=>-.102+.004*o+(.007+.012*s)*t*t
    const h=.0048+.038*o+.008*s
    const bottom=t=>top(t)-h*pow(1-t*t,.63)
    paint(lips,0,w+.002,t=>bottom(t)+.0007,.0026,.001)
    mouth.reshape((u,v)=>{
      const t=-cos(u*PI), x=w*t, y=mix(bottom(t),top(t),v)
      return [x,y,front(x,y)-.002]
    })
    const th=Math.min(.010,Math.max(0,(h-.008)*.63))
    teeth.visible=th>.0004
    paint(teeth,0,w*.87,t=>top(t*.87)-th*.5,Math.max(.0001,.51*th),.0029,.56)
    const tongueH=Math.max(0,(h-.014)*.33)
    tongue.visible=tongueH>.0004
    paint(tongue,0,w*.66,t=>bottom(t*.66)+.5*tongueH,Math.max(.0001,.51*tongueH),.0029,.82)
    prevO=o; prevS=s
  }
}
function hairstyle(head,m) {
  // A combed crown and two uneven layers around the nape.
  surface(head,m.hair,68,21,(u,v)=>{
    const t=TAU*u, h=.102-.22*ease(.88,-.6,cos(t))+.008*sin(t*5)
    const a=mix(Math.asin(h/.225),PI/2,v)
    const r=(.193+.003*cos(11*t+v*4))*cos(a)
    return [r*spow(sin(t),.94),.225*sin(a),.008-r*spow(cos(t),.94)]
  })
  for(let i=-4;i<=4;i++){
    const t=i*.33+.065*sin(1.67*i), h=.009*sin(4.12*i-.2)+.011*abs(t)
    const p=(dt,y,r,w,d)=>[r*sin(t+dt),y,.009+r*cos(t+dt),w,d]
    const sway=.073*sin(i*4+.37)
    sweep(head,m.hair,
      [p(-.18,.135,.12,.007,.009),p(-.1,.074,.147,.067,.044),
       p(.02,-.021,.173,.062,.032),p(sway,-.09+h,.15,.052,.032),
       p(-.06+sway,-.132+h,.121,.031,.022),p(-.1+sway,-.156+h,.099,.003,.003)],V(cos(t),0,-sin(t)),12,3)
  }
  for(let i=-4;i<=4;i++){
    const t=i*.34+.073*sin(2.43*i)+.057, h=.023*sin(2.13*i-.2)
    const p=(dt,y,r,w,d)=>[r*sin(t+dt),y,.009+r*cos(t+dt),w,d]
    sweep(head,i%3?m.hair:m.wave,
      [p(-.32,.194,.039,.01,.007),p(-.25,.166,.11,.039,.027),
       p(-.21,.111,.158,.058,.04),p(-.075,.055+h*.33,.18,.062,.042),
       p(.073,-.003+h,.183,.044,.029),p(.159,-.046+h,.186,.022,.02),
       p(.24,-.065+h,.187,.001,.001)],V(cos(t),0,-sin(t)),13,3)
  }
  const lock=(mat,rows,axis=V(1,0,0))=>sweep(head,mat,rows,axis,18,5)
  for(const s of [-1,1]) {
    lock(m.hair,[[.116*s,.177,-.022,.015,.01],[.161*s,.109,-.06,.061,.044],
      [.17*s,.036,-.065,.043,.029],[.162*s,-.034,-.074,.022,.018],
      [.159*s,-.07,-.066,.0001,.0001]],V(0,0,1))
    lock(m.wave,[[.123*s,.157,-.01,.01,.002],[.166*s,.11,-.028,.05,.046],
      [.187*s,.081,-.036,.031,.023],[.213*s,.071,-.06,.0001,.0001]],V(0,0,1))
  }
  lock(m.hair,[[.088,.174,-.035,.001,.001],[.003,.2,-.084,.082,.052],
    [-.087,.165,-.108,.079,.061],[-.15,.112,-.082,.051,.046],[-.182,.033,-.102,.001,.001]])
  lock(m.wave,[[.083,.151,.012,.01,.006],[.063,.197,-.055,.071,.046],
    [-.023,.199,-.122,.070,.062],[-.104,.162,-.137,.063,.048],
    [-.168,.104,-.127,.027,.029],[-.195,.096,-.104,.0001,.0001]])
  lock(m.hair,[[.091,.177,-.067,.011,.018],[.056,.173,-.126,.067,.055],
    [-.041,.132,-.165,.074,.057],[-.095,.094,-.162,.043,.035],
    [-.168,.073,-.144,.001,.001]])
  lock(m.tuft,[[.073,.17,-.097,.017,.01],[.047,.185,-.147,.044,.042],
    [-.012,.157,-.183,.052,.037],[-.077,.123,-.206,.03,.021],
    [-.125,.116,-.212,.001,.001]])
  lock(m.wave,[[.074,.168,-.065,.01,.015],[.061,.156,-.138,.043,.045],
    [.031,.113,-.176,.047,.033],[-.014,.083,-.19,.029,.021],
    [-.057,.063,-.186,.001,.001]])
  lock(m.hair,[[.064,.151,-.041,.001,.005],[.103,.17,-.104,.052,.058],
    [.134,.115,-.128,.046,.042],[.146,.073,-.113,.032,.027],
    [.148,.013,-.111,.001,.001]])
  lock(m.wave,[[.064,.169,-.073,.008,.007],[.112,.185,-.086,.047,.037],
    [.155,.14,-.092,.042,.033],[.181,.099,-.097,.026,.022],
    [.197,.082,-.113,.0001,.0001]],V(0,0,1))
  lock(m.tuft,[[.038,.2,-.008,.004,.002],[-.018,.224,-.052,.042,.028],
    [-.06,.249,-.068,.026,.019],[-.11,.232,-.088,.001,.001]],V(0,0,1))
}
function headphones(head,m) {
  const set=group(head,'Headphones',0,0,.007)
  const arch=(mat,rx,ry,h,w,from,to)=>{
    const rows=[]
    for(let i=0;i<=16;i++){
      const t=mix(from,to,i/16)
      rows.push([rx*sin(t),.023+ry*cos(t),0,w,h])
    }
    sweep(set,mat,rows,V(0,0,1),12,2)
  }
  arch(m.pad,.212,.212,.012,.029,-1.05,1.05)
  arch(m.cup,.219,.225,.011,.031,-1.24,1.24)
  arch(m.steel,.219,.221,.005,.013,-1.53,1.53)
  for(const s of [-1,1]){
    const cup=group(set,s===1?'Right earcup':'Left earcup',s*.181,-.019,0)
    cup.rotation.z=-s*(PI/2-.08)
    const disk=(mat,rows)=>lathe(cup,mat,rows.map(([h,r])=>[h,r,r*.87]),32,.94)
    disk(m.pad,[[-.015,.001],[-.014,.061],[-.003,.081],[.015,.084],[.026,.073],[.027,.001]])
    disk(m.band,[[.019,.001],[.02,.078],[.024,.084],[.044,.084],[.049,.076],[.049,.001]])
    disk(m.steel,[[.044,.075],[.045,.082],[.048,.082],[.049,.076]])
    disk(m.cup,[[.046,.001],[.047,.079],[.058,.077],[.067,.066],[.07,.053],[.071,.001]])
    disk(m.pad,[[.066,.001],[.067,.064],[.071,.057],[.072,.001]])
    disk(m.mint,[[.069,.053],[.072,.055],[.074,.053],[.073,.048]])
    disk(m.band,[[.071,.001],[.072,.05],[.074,.049],[.074,.001]])
    for(let i=-1;i<=1;i++){
      const h=i===0?.02:i===s?.012:.009
      cord(cup,m.mint,.003,[[-h,.075,i*.011],[h,.075,i*.011]],5)
      for(const x of [-h,h]) oval(cup,m.mint,x,.075,i*.011,.003,.003,.003,10)
    }
    oval(cup,m.brass,-s*.075,.044,.001,.014,.012,.023,16)
    batch(cup)
  }
  batch(set)
}
function hoodie(parent,m) {
  const o=group(parent,'Hoodie')
  lathe(o,m.knit,[
    [.535,.05,.05],[.55,.165,.115],[.608,.203,.148],[.658,.209,.15],
    [.678,.201,.147],[.703,.202,.146],[.779,.189,.132,-.008],
    [.867,.199,.138,-.016],[.937,.217,.129,-.02],[.983,.206,.115,-.022],
    [1.014,.156,.086,-.026],[1.037,.084,.068,-.031],[1.04,.001,.001,-.031]
  ],56,.86,(x,y,z,t)=>{
    const f=(.004*sin(8*t+7*y)+.002*cos(15*t-12*y))*ease(.98,.65,y)
    return [x+f*sin(t),y,z-f*cos(t)]
  })
  lathe(o,m.rib,[[.549,.168,.116],[.557,.196,.141],[.579,.2,.146],[.593,.194,.14]],56,.9)
  lathe(o,m.face,[[.965,.073,.066,-.034],[1.037,.07,.063,-.043],[1.11,.064,.059,-.054],
    [1.16,.074,.062,-.055]],28,1,(x,y,z)=>[x,y,z,C(0xd28861).lerp(C(0x92513c),.67*ease(1.027,1.12,y))])
  // Hood folds drape past the shoulders, with an overlapping neck opening.
  lathe(o,m.rib,[[.768,.01,.008,.112],[.811,.11,.033,.114],[.922,.168,.059,.109],
    [.989,.164,.077,.087],[1.023,.126,.08,.065],[1.031,.023,.031,.054]],44,.95)
  for(const s of [-1,1]){
    const p=(x,y,z,w,d)=>[s*x,y,z,w,d]
    sweep(o,m.knit,[p(-.036,.96,-.131,.006,.004),p(.042,.975,-.131,.034,.02),
      p(.115,1.015,-.092,.047,.026),p(.145,1.022,.022,.056,.033),
      p(.124,.977,.124,.051,.031),p(.066,.924,.148,.049,.025),p(-.036,.895,.14,.019,.007)],V(0,1,0),22)
    sweep(o,m.fold,[p(-.025,.976,-.132,.009,.008),p(.043,.995,-.129,.022,.025),
      p(.102,1.037,-.088,.028,.032),p(.122,1.056,.009,.033,.035),
      p(.092,1.054,.094,.035,.035),p(.02,1.032,.132,.033,.027),
      p(-.044,1.023,.134,.013,.009)],V(0,1,0),20)
    const length=s===1?.794:.82
    const pts=[[.043*s,.979,-.151],[.043*s,.933,-.162],[.048*s,.876,-.16],[.044*s,length,-.153]]
    oval(o,m.lining,...pts[0],.009,.009,.004)
    cord(o,m.strings,.004,pts)
    cord(o,m.brass,.005,[[.044*s,length+.007,-.154],[.044*s,length-.009,-.152]],4)
    cord(o,m.seam,.0028,[[.079*s,.735,-.138],[.099*s,.7,-.14],[.141*s,.651,-.119]])
  }
  cord(o,m.seam,.0028,[[-.079,.735,-.138],[0,.735,-.15],[.079,.735,-.138]])
  // Embroidered sun on the chest.
  const pin=group(o,'Chest embroidery',-.111,.887,-.141)
  pin.rotation.y=.36
  oval(pin,m.brass,0,0,0,.016,.016,.004,16)
  for(let i=0;i<8;i++){
    const a=i*PI/4
    cord(pin,m.strings,.002,[[.021*cos(a),.021*sin(a),0],[.027*cos(a),.027*sin(a),0]],4)
  }
  batch(pin); batch(o)
  return o
}

// Bind existing sweater vertices in their original order. The hem follows
// the seated pelvis, the waist follows the lumbar joint, and the shoulder
// patches are carried by their corresponding clavicles.
function dressRig(garment){
  const parts=garment.children.filter(o=>o.isMesh).map(o=>{
    const g=o.geometry,p=g.attributes.position,rest=p.array.slice()
    const weights=[]
    for(let i=0;i<p.count;i++){
      const x=p.getX(i),y=p.getY(i)
      const hem=1-ease(.594,.741,y)
      const lumbar=(1-hem)*(1-ease(.714,.894,y))
      const shoulder=ease(.123,.198,abs(x))*ease(.848,.969,y)
      if(hem+lumbar+shoulder>0)weights.push([i,hem,lumbar,shoulder,x<0?0:1])
    }
    // Sphere poles duplicated at a UV seam can be unreferenced by any
    // triangle. Keep their source normals through each deformation.
    const used=new Uint8Array(p.count),poles=[]
    for(const i of g.index.array)used[i]=1
    for(let i=0;i<used.length;i++)if(!used[i])poles.push([i,V().fromBufferAttribute(g.attributes.normal,i)])
    p.setUsage(THREE.DynamicDrawUsage)
    return {g,p,rest,weights,poles}
  })
  const v=V(),temp=V(),result=V()
  return (hips,lumbar,shoulders)=>{
    for(const {g,p,rest,weights,poles} of parts){
      for(const [i,h,l,w,j] of weights){
        v.fromArray(rest,i*3)
        result.copy(v).multiplyScalar(1-h-l)
        if(h)result.addScaledVector(temp.copy(v).applyMatrix4(hips),h)
        if(l)result.addScaledVector(temp.copy(v).applyMatrix4(lumbar),l)
        if(w)result.addScaledVector(shoulders[j],w)
        p.setXYZ(i,result.x,result.y,result.z)
      }
      p.needsUpdate=true
      g.computeVertexNormals()
      for(const [i,n] of poles)g.attributes.normal.setXYZ(i,n.x,n.y,n.z)
      g.boundingBox=g.boundingSphere=null
    }
  }
}
function legs(parent,m) {
  const o=group(parent,'Trousers')
  oval(o,m.jean,0,.584,.025,.201,.092,.147)
  for(const s of [-1,1]) {
    const p=(x,y,z,w,d)=>[s*x,y,z,w,d]
    sweep(o,m.jean,[p(.091,.589,.119,.04,.04),p(.092,.593,.04,.105,.105),p(.106,.588,-.123,.101,.096),
      p(.125,.563,-.257,.091,.089),p(.129,.54,-.318,.087,.087),p(.131,.483,-.347,.08,.07),
      p(.133,.426,-.345,.081,.068),p(.135,.398,-.335,.075,.064),p(.137,.324,-.334,.069,.064),
      p(.143,.231,-.331,.062,.06),p(.144,.207,-.334,.066,.057),p(.146,.175,-.336,.053,.055)],V(1,0,0),22)
    const shoe=group(parent,s===1?'Right sneaker':'Left sneaker',s*.146,0,-.333)
    shoe.rotation.y=.18*s
    const profile=(mat,rows)=>lathe(shoe,mat,rows,28,.79)
    profile(m.jeanRib,[[.145,.046,.046],[.15,.054,.053],[.177,.056,.056],[.188,.051,.052]])
    profile(m.laces,[[.081,.047,.047],[.152,.048,.048]])
    profile(m.gum,[[.011,.001,.001,-.065],[.011,.06,.128,-.065],[.016,.068,.139,-.065],[.029,.068,.139,-.065]])
    profile(m.sole,[[.024,.067,.137,-.065],[.028,.07,.14,-.065],[.048,.069,.14,-.065],[.053,.065,.135,-.065]])
    profile(m.suede,[[.04,.064,.134,-.065],[.064,.066,.135,-.065],[.079,.064,.125,-.06],
      [.097,.059,.092,-.031],[.126,.058,.061,.001],[.135,.055,.056,.001],[.131,.042,.045,.001]])
    oval(shoe,m.laces,0,.063,-.154,.057,.028,.05,16)
    for(let i=0;i<3;i++){
      const y=.104+.012*i, z=-.124+.022*i
      cord(shoe,m.laces,.004,[[-.038,y-.018,z],[0,y,z],[.038,y-.018,z]])
    }
    for(const j of [-1,1]) cord(shoe,m.strings,.006,[[j*.061,.069,-.099],[j*.064,.081,-.059],[j*.059,.1,.012]])
    batch(shoe)
  }
  batch(o)
}
function hand(root,s,m) {
  const o=group(root,s===-1?'Left palm':'Right palm')
  const palm=sweep(o,m.skin,[[0,0,.081,.004,.003],[0,0,.062,.032,.026],
    [0,0,.04,.034,.025],[0,0,.014,.042,.025],[0,0,-.012,.043,.022],
    [0,0,-.028,.04,.018],[0,0,-.039,.031,.011],[0,0,-.042,.001,.001]],V(1,0,0),16,3)
  sweep(o,m.skin,[[-s*.015,0,.033,.008],[-s*.027,-.003,.018,.019],[-s*.043,-.009,-.003,.016],
    [-s*.058,-.016,-.03,.012],[-s*.061,-.019,-.039,.001]],V(0,1,0))
  const fingers=[0,1,2,3].map(i=>{
    const f=group(o,['Index','Middle','Ring','Little'][i],s*(i-1.5)*.019,.003,-.024)
    const r=.011-i*.0006, l=[.065,.072,.065,.052][i]
    sweep(f,m.skin,[[0,0,.01,.003],[0,0,0,r],[0,.002,-.46*l,r],[0,-.008,-.82*l,r*.93],
      [0,-.02,-l,r*.78],[0,-.025,-l-.003,.0001]],V(1,0,0),10,3)
    return f
  })
  const firstThumb=palm.geometry.attributes.position.count
  batch(o)
  const skin=o.children.find(part=>part.isMesh).geometry
  const p=skin.attributes.position,rest=p.array.slice(),v=V()
  const base=V(-s*.021,-.002,.016),q=new THREE.Quaternion()
  let priorGrip,priorOpen,priorWrist,priorThumb
  function articulate(grip,open,wrist,thumb){
    if(grip===priorGrip&&open===priorOpen&&wrist===priorWrist&&thumb===priorThumb)return
    priorGrip=grip;priorOpen=open;priorWrist=wrist;priorThumb=thumb
    // Bend the heel of the hand into its cuff. The fingertips stay fixed
    // on the switches while the wrist steers inside the microphone stand.
    for(let i=0;i<firstThumb;i++){
      const k=i*3
      p.array[k]=rest[k]+wrist*ease(.007,.055,rest[k+2])
    }
    q.setFromEuler(new THREE.Euler(-.094-.185*grip+.21*open-.47*thumb,-s*(.235*grip-.11*open+1.32*thumb),0,'YXZ'))
    for(let i=firstThumb;i<p.count;i++){
      v.fromArray(rest,i*3).sub(base).applyQuaternion(q).add(base)
      p.setXYZ(i,v.x,v.y,v.z)
    }
    p.needsUpdate=true
    skin.computeVertexNormals()
    skin.boundingBox=skin.boundingSphere=null
  }
  return {o,fingers,articulate}
}
function arm(root,s,m){
  const {o,fingers,articulate}=hand(root,s,m)
  const cloth=surface(root,m.knit,20,39,null,true,true)
  const cuff=surface(root,m.rib,20,15,null,true,true)
  const row=(p,r,h=r)=>[p.x,p.y,p.z,r,h]
  // Compress soft fleece against the desk edge instead of passing through it.
  const sleeveShape=(rows,axis,clearance)=>{
    const fn=sweepFn(rows,axis)
    return (u,v)=>{
      const p=fn(u,v)
      if(p[2]<-.255 && p[1]<.784){
        const compressed=.77+.014*Math.exp((p[1]-.784)/.014)
        p[1]=mix(p[1],compressed,ease(-.255,-.298,p[2]))
      }
      if(s===1&&p[0]>.312&&p[1]>.825&&abs(p[2]+.356)<.08){
        const avoid=ease(.08,.034,abs(p[2]+.356))*ease(.833,.85,p[1])*ease(1.08,1.01,p[1])
        const compressed=.312+.010*(1-Math.exp((.312-p[0])/.011))
        p[0]=mix(p[0],compressed,avoid*clearance)
      }
      return p
    }
  }
  // Flex distal joints without changing vertex order or the baked occlusion.
  const joints=fingers.map((f,i)=>{
    const g=f.children[0].geometry, p=g.attributes.position, rest=p.array.slice()
    const hinge=-.41*[.065,.072,.065,.052][i]
    let last=0
    return angle=>{
      if(last===angle) return
      last=angle
      const c=cos(angle), s=sin(angle)
      for(let k=0;k<rest.length;k+=3) {
        const z=rest[k+2]-hinge
        if(z>=0) continue
        const y=rest[k+1]
        p.array[k+1]=y*c-z*s
        p.array[k+2]=hinge+y*s+z*c
      }
      p.needsUpdate=true
      g.computeVertexNormals()
      g.boundingBox=null;g.boundingSphere=null
    }
  })
  return solveArm(s,{o,fingers,articulate,joints,bind(shoulder,elbow,wrist,drive){
      const fore=wrist.clone().sub(elbow).normalize(), upper=elbow.clone().sub(shoulder).normalize()
      const axis=V().crossVectors(upper,fore).normalize()
      if(axis.lengthSq()<.01) axis.set(1,0,0)
      const back=(d,r)=>row(wrist.clone().addScaledVector(fore,-d),r)
      // Round the bend with a rational quadratic arc tangent to both bones.
      // Its radius follows the bend angle, preserving the inside of the sleeve.
      const u=shoulder.distanceTo(elbow), f=elbow.distanceTo(wrist)
      const cosine=sqrt(clamp((1+upper.dot(fore))*.5,.025,.985))
      const tangent=Math.min(.54*u,.5*f,.081*sqrt(1-cosine*cosine)/cosine)
      const start=elbow.clone().addScaledVector(upper,-tangent)
      const end=elbow.clone().addScaledVector(fore,tangent)
      const arc=[]
      for(let i=0;i<=5;i++) {
        const t=i/5, a=(1-t)**2, b=2*cosine*t*(1-t), c=t*t
        const p=start.clone().multiplyScalar(a).addScaledVector(elbow,b).addScaledVector(end,c).divideScalar(a+b+c)
        arc.push(row(p,.069+.003*sin(PI*t)))
      }
      cloth.reshape(sleeveShape([
        row(shoulder.clone().addScaledVector(upper,-.067),.005),
        row(shoulder.clone().addScaledVector(upper,-.046),.055),row(shoulder,.081),
        row(shoulder.clone().lerp(start,.45),.079),
        row(shoulder.clone().lerp(start,.79),.073),...arc,
        back(.69*(f-tangent),.065),back(.46*(f-tangent),.058),back(.057,.061),back(.044,.046)
      ],axis,drive))
      cuff.reshape(sleeveShape([back(.057,.044),back(.051,.048),back(.012,.044),
        back(.003,.04),back(.002,.034),back(.014,.028)],axis,drive))
  }})
}

// Both skins consume the same chair-space wrist, elbow and finger solve.
function solveArm(s,{o,fingers,articulate,joints,bind}){
  return (shoulder,target,t,center,desk,eye)=>{
    const weight=target?clamp(target.confidence??1,0,1):0
    const drive=1-weight
    const palm=V(desk.x,desk.y,desk.z)
    if(weight) palm.lerp(V(target.x,target.y,target.z),weight)
    palm.y=Math.max(palm.y,.82)
    if(weight) {
      // Keep a low wrist ahead of the shoulder even while leaning over
      // the keyboard. This also keeps the elbow swing away from its pole.
      const ahead=shoulder.z-.131
      palm.z=Math.min(palm.z,ahead)-Math.max(0,.03-abs(palm.z-ahead))**2/.12
      // When the palm is over the face, bias it toward the camera.
      const nearFace=ease(1.007,1.14,palm.y)*ease(.345,.236,abs(palm.x-center.x))
      palm.z=mix(palm.z,Math.min(palm.z,center.z-.287),nearFace)
      // Route a low right wrist inside the condenser and boom arm, unless it is well past them.
      if(s===1) {
        const nearMic=ease(-.53,-.41,palm.z)*ease(-.2,-.29,palm.z)*ease(1.14,.97,palm.y)*ease(.56,.42,palm.x)
        palm.x=mix(palm.x,Math.min(palm.x,.284),nearMic*(1-drive))
      }
    }
    const rise=ease(.855,1.173,palm.y)
    const lift=weight*rise
    // Tracked digits and wrists count in full, except where they would reach the desk.
    const tracked=weight*ease(.83,.93,palm.y)
    const lateral=clamp(palm.x-shoulder.x,-.32,.32)
    const yaw=s*.082-.51*lateral
    const roll=.58*lateral-s*.137+.036*sin(t*3.2+s)
    // Blend two complete wrist orientations, avoiding gimbal flips as a
    // palm turns from the mouse to a vertical wave.
    o.rotation.set(desk.pitch,desk.yaw,desk.roll,'YXZ')
    const orientation=new THREE.Quaternion()
    if(target?.rotation)orientation.fromArray(target.rotation)
    else orientation.setFromEuler(new THREE.Euler(1.48+.045*sin(t*2.4+s),yaw,roll,'YXZ'))
    o.quaternion.slerp(orientation,target?.rotation ? tracked : weight*ease(0,1,Math.min(1,rise*1.32)))
    const bendWrist=s===1?-.021*drive*desk.grip*ease(.286,.323,palm.x)*ease(-.54,-.433,palm.z):0
    const digits=target?.fingers,shape=digits?tracked:lift
    articulate(drive*desk.grip,shape,bendWrist,shape*(digits?.[0]??0))
    const offset=V(bendWrist,0,.046).applyQuaternion(o.quaternion)
    const wrist=palm.clone().add(offset), line=wrist.clone().sub(shoulder)
    if(drive && line.length()>.559){
      shoulder.addScaledVector(line,Math.min(.048,line.length()-.559)/line.length()*drive)
      line.subVectors(wrist,shoulder)
    }
    const maxReach=.584+.04*drive
    const d=line.length()
    const dist=Math.min(maxReach,d)-Math.max(0,.043-abs(d-maxReach))**2/.172
    line.normalize()
    wrist.copy(shoulder).addScaledVector(line,dist)
    o.position.copy(wrist).sub(offset)
    fingers.forEach((f,i)=>{
      const open=lift*(.66+.34*sin(3.56*t+.86*i+s))
      const spread=-s*(i-1.5)*desk.spread-(i>=2?.205*desk.grip:0)
      const curl=digits?.[i+1]
      const fan=digits ? (.012+.224*digits[5])*(1-.94*curl) : .158+.027*open
      f.rotation.x=mix(desk.flex[i],digits ? .08-1.38*curl-.16*curl**3 : -.088+.081*open-.024*i,shape)
      f.rotation.y=mix(spread-(i===0?.195*desk.scroll:0),-s*(i-1.5)*fan,shape)
      joints[i](-mix(desk.curl[i],digits ? 1.42*curl-.12+.3*curl**3 : .034+.043*i-.03*open,shape))
    })
    // Carry a local bend direction with the forearm's swing. Unlike a fixed
    // world-space pole, this stays continuous when a hand crosses the chest.
    const swivel=s===1?.38*desk.grip*drive:0
    const pole=V(s*(.276+.76*rise)-swivel,-1,0).normalize()
    pole.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(V(0,0,-1),line))
    const elbow=shoulder.clone().lerp(wrist,.465)
    const bend=.289**2-(dist*.5)**2
    const depth=Math.sqrt(.0008+.5*(bend+Math.hypot(bend,.003)))
    elbow.addScaledVector(pole,depth)
    const floor=.768+.011*desk.grip*drive
    elbow.y=Math.max(floor,elbow.y)+Math.max(0,.028-abs(elbow.y-floor))**2/.112
    // At seated eye height keep the start of the sleeve behind the camera.
    // Rebind only after solving the elbow and wrist so hand contact is unchanged.
    if(eye)shoulder=V(eye.x+s*.03,.83,eye.z+.112)
    bind(shoulder,elbow,wrist,drive)
  }
}
export function createAvatar(rig=null){
  const root=group(null,'Seated avatar')
  const pivot=group(root,'Spine',0,.59,0)
  const chest=group(pivot,'Thorax',0,.222,0)
  const torso=group(chest,'Upper body',0,-.812,0)
  const neck=group(torso,'Neck pivot',0,1.198,-.053)
  const head=group(neck,'Head',0,.087,-.002)
  let face,dress,arms
  if(rig){
    face=rig.face
    arms=rig.arms.map((arm,i)=>solveArm(i?1:-1,arm))
  }else{
    const m=makeFinishes()
    sculptFace(head,m)
    hairstyle(head,m)
    headphones(head,m)
    batch(head)
    face=expression(head,m)
    dress=dressRig(hoodie(torso,m))
    legs(root,m)
    arms=[arm(root,-1,m),arm(root,1,m)]
  }
  const clavicles=[-1,1].map(s=>group(torso,s===-1?'Left clavicle':'Right clavicle',s*.067,.944,-.018))
  const thoraxQ=new THREE.Quaternion(),look=new THREE.Euler(0,0,0,'YXZ')
  const hips=new THREE.Matrix4(),lumbar=new THREE.Matrix4(),upper=new THREE.Matrix4()
  const lumbarOrigin=new THREE.Matrix4().makeTranslation(0,-.59,0)
  function update(pose={},elapsed=0,dt=1/60,eye=null){
    const {yaw=0,pitch=0,roll=0,leanX=0,leanZ=0,blinkL=0,blinkR=0,
      mouth=0,smile=.22,brow=0,leftHand=null,rightHand=null}=pose
    const desk=pose.deskHands??restingHands(elapsed)
    const hands=[leftHand,rightHand]
    const cycle=elapsed*1.58+.32*sin(elapsed*.47)
    const breath=sin(cycle)+.26*sin(2*cycle-.38)
    const torsoYaw=pose.torsoYaw??yaw
    const reach=desk[1].grip*ease(-.45,-.56,desk[1].z)
    const lean=clamp(leanZ/.693,-.24,.126),side=-clamp(leanX/.693,-.255,.255)
    pivot.position.y=.59+.0011*breath
    pivot.rotation.set(.71*lean,.056*torsoYaw,.71*side,'YXZ')
    chest.position.y=.222+.0015*breath
    chest.rotation.set(.46*lean+.075*pitch-.047*reach-.005*breath,
      .125*torsoYaw+.032*reach,.46*side+.086*roll,'YXZ')
    // Compose in chair space, independent of the scene's parent transform.
    pivot.updateMatrix();chest.updateMatrix();torso.updateMatrix()
    upper.copy(pivot.matrix).multiply(chest.matrix).multiply(torso.matrix)
    hips.copy(upper).invert()
    lumbar.copy(hips).multiply(pivot.matrix).multiply(lumbarOrigin)
    thoraxQ.multiplyQuaternions(pivot.quaternion,chest.quaternion)
    // Exact world gaze with the torso's contribution removed. Both the
    // external camera and the POV can use Head for the same optical axes.
    neck.quaternion.copy(thoraxQ).invert().multiply(new THREE.Quaternion().setFromEuler(look.set(pitch,yaw,roll)))
    neck.position.set(-.008*sin(yaw),1.198+.013*ease(.21,.97,-pitch),-.053-.009*(1-cos(pitch)))
    const center=head.position.clone().applyQuaternion(neck.quaternion).add(neck.position).applyMatrix4(upper)
    rig?.body(pivot,chest,neck,eye)
    const offsets=[]
    for(let i=0;i<2;i++){
      const s=i?1:-1,hand=hands[i],rest=desk[i],clavicle=clavicles[i]
      const weight=hand?clamp(hand.confidence??1,0,1):0
      const x=mix(rest.x,hand?.x??0,weight),y=mix(rest.y,hand?.y??0,weight),z=mix(rest.z,hand?.z??0,weight)
      const raised=ease(.836,1.395,y)
      const reachAcross=ease(.195,-.11,s*x)
      const forward=ease(-.394,-.575,z)
      const lift=.31*raised+.068*forward+.01*breath+.035*ease(.832,.89,y)
      const protract=.39*reachAcross+.231*forward+.098*raised
      clavicle.rotation.set(0,s*protract,s*lift,'YXZ')
      const restPoint=V(s*.182,.933,-.017)
      const shoulder=V(s*.115,-.011,.001).applyQuaternion(clavicle.quaternion).add(clavicle.position).applyMatrix4(upper)
      arms[i](shoulder,hand,elapsed,center,rest,eye)
      offsets.push(shoulder.applyMatrix4(hips).sub(restPoint))
    }
    dress?.(hips,lumbar,offsets)
    rig?.gaze(pose.gazeYaw??0,pose.gazePitch??0)
    face(blinkL,blinkR,clamp(mouth,0,1),clamp(smile,0,1),brow)
  }
  update()
  return {root:rig?.root??root,update}
}
