// Run with node desk-src/aurora.mjs. The canvas is painted from a fixed seed
// in a fresh offline context. Only the resulting wallpaper is used at runtime.
import { chromium } from 'playwright'
import { writeFile } from 'node:fs/promises'

const browser = await chromium.launch({
  channel:'chrome', headless:true,
  args:['--disable-background-networking','--disable-sync','--disable-extensions']
})
try {
  const context = await browser.newContext({offline:true, permissions:[]})
  await context.route('**/*', r => r.abort())
  const page = await context.newPage()
  const pixels = await page.evaluate(paint)
  for(const [ext,data] of Object.entries(pixels))
    await writeFile(new URL('aurora.'+ext,import.meta.url),Buffer.from(data,'base64'))
} finally {
  await browser.close()
}

function paint() {
  const W=1920,H=1080, lake=678
  const canvas=document.createElement('canvas')
  canvas.width=W; canvas.height=H
  const c=canvas.getContext('2d')
  const {sin,cos,PI,abs,pow,exp}=Math
  let seed=14321
  const random=()=> (seed=seed*16807%2147483647)/2147483647
  const between=(a,b)=>a+(b-a)*random()
  function rect(x,y,w,h,color) {
    c.fillStyle=color; c.fillRect(x,y,w,h)
  }
  function dot(x,y,r,color) {
    c.fillStyle=color; c.beginPath(); c.arc(x,y,r,0,PI*2); c.fill()
  }
  function shape(color,points) {
    c.fillStyle=color; c.beginPath()
    for(const [x,y] of points)c.lineTo(x,y)
    c.closePath(); c.fill()
  }
  function linear(y0,y1,...colors) {
    const g=c.createLinearGradient(0,y0,0,y1)
    colors.forEach((color,i)=>g.addColorStop(i/(colors.length-1),color))
    return g
  }
  function glow(x,y,r,color) {
    const g=c.createRadialGradient(x,y,0,x,y,r)
    g.addColorStop(0,color); g.addColorStop(1,color.slice(0,7)+'00')
    dot(x,y,r,g)
  }
  function sparkle(x,y,r,color) {
    shape(color,[[x-r,y],[x-.15*r,y-.21*r],[x,y-1.53*r],[x+.15*r,y-.21*r],
      [x+r,y],[x+.15*r,y+.21*r],[x,y+1.53*r],[x-.15*r,y+.21*r]])
  }
  function pine(x,y,h,color) {
    shape(color,[[x,y-h],[x+.015*h,y],[x-.015*h,y]])
    for(let i=0;i<12;i++) {
      const t=i/12
      const base=y-h*(.93-.8*t)
      for(const side of [-1,1]){
        const w=h*(.025+.125*t)*between(.78,1.16)*side
        const a=base+h*between(.076,.125)
        shape(color,[[x,base-h*.071],[x+w*.51,base+.042*h],[x+w*.44,base+h*.024],
          [x+w*.74,a-h*.018],[x+w,a],[x+w*.54,a-.011*h],[x+w*.71,a+.016*h],
          [x+w*.29,a+.006*h],[x+w*.39,a+.026*h],[x,a]])
      }
    }
  }
  function ridge(points,color,trees=0,roughness=.6,shore=null) {
    const line=[]
    function split([x,y],[u,v]){
      if(u-x<5){line.push([x,y]);return}
      const mid=[(x+u)/2,(y+v)/2+between(-1,1)*roughness*pow(u-x,.66)]
      split([x,y],mid);split(mid,[u,v])
    }
    for(let i=1;i<points.length;i++)split(points[i-1],points[i])
    line.push(points.at(-1))
    shape(color,[...line,...(shore??[[line.at(-1)[0],H],[line[0][0],H]])])
    if(trees)for(const [x,y] of line)if(random()>.43)pine(x,y+2,trees*between(.3,1.1),color)
    return line
  }

  rect(0,0,W,H,linear(0,665,'#0c1442','#142260','#1d4583','#208cb4','#6accca','#ffd0a6'))
  glow(1390,374,546,'#604ec695')
  glow(628,379,475,'#177eff75')
  for(let i=0;i<1510;i++) {
    const x=random()*W,y=random()*515,r=.36+pow(random(),3)*1.72
    c.globalAlpha=between(.35,1)*(1-pow(y/520,3))
    dot(x,y,r,'#defcff')
    if(r>2.01){
      glow(x,y,16,'#7ac6ffb0')
      sparkle(x,y,between(3,7),'#f5ffff')
    }
  }
  c.globalAlpha=1

  // Fine vertical light shafts form translucent, overlapping curtains.
  function curtain(lip,extent,power,hue) {
    c.globalCompositeOperation='screen'
    for(let x=0;x<W;x++){
      const y=lip(x),h=extent(x)*(1+.12*cos(x*.024)+.09*sin(x*.061)+.043*sin(x*.196))
      const g=c.createLinearGradient(0,y-h,0,y+h*.21)
      for(const [v,color] of [[0,'#634fe200'],[.28,'#4a77da26'],[.54,hue+'61'],
        [.73,hue+'aa'],[.792,hue+'ea'],[.824,'#91ffe9cc'],[.848,hue+'62'],[1,hue+'00']])g.addColorStop(v,color)
      c.globalAlpha=power(x)*(.78+.08*cos(x*.21)+.076*sin(x*.65)+.066*sin(x*.088)+.11*random())
      rect(x,y-h,1,1.22*h,g)
    }
    c.globalAlpha=1; c.globalCompositeOperation='source-over'
  }
  curtain(x=>86+.19*x+71*cos(x*.0056),x=>302+90*sin(x*.004),
    x=>.55+.20*sin(x*.01),'#20d4eb')
  curtain(x=>244+118*sin(x*.0043-1)+53*sin(x*.0075+.9)+.022*x,
    x=>375+112*sin(x*.006),x=>.75+.18*sin(x*.011),'#00f5a3')
  curtain(x=>346+89*sin(x*.0041-.7)+24*sin(x*.009+.5),
    x=>213+91*cos(x*.003),x=>.32+.26*cos(x*.004-.9),'#18f5be')

  // A cold moon above the eastern range and two meteor trails.
  const moonX=1236,moonY=318
  glow(moonX,moonY,160,'#d0fffb70')
  glow(moonX,moonY,77,'#fffcdb6b')
  dot(moonX,moonY,39,'#fffbe0')
  for(const [x,y,w] of [[428,158,153],[1531,107,91]]) {
    const streak=c.createLinearGradient(x,y,x+w,y-w*.39)
    streak.addColorStop(0,'#fcffff');streak.addColorStop(1,'#a9fcff00')
    shape(streak,[[x,y-1.4],[x+w,y-w*.39],[x,y+1.4]])
    sparkle(x,y,4,'#fffff0')
  }
  for(let i=0;i<36;i++) {
    const x=between(-6,W+60), y=between(425,575),w=between(37,130),h=between(2,10)
    shape('#a5f1ee52',[[x-w,y],[x-.24*w,y-h*.55],[x,y-h],[x+.56*w,y-.31*h],[x+w,y],[x,y+h*.22]])
  }

  ridge([[0,445],[314,503],[566,449],[821,551],[1005,467],[1154,530],[1267,461],
    [1431,530],[1600,447],[1920,448]],linear(453,lake,'#4882a8','#93c0c1'))
  // Faceted alpine peaks with a narrow fringe of moonlit snow.
  function peak(x,y,w,color,shade,light,side) {
    c.save();c.translate(x,y);c.scale(side,1)
    const h=lake-y
    const points=[[-w,h],[-.51*w,h*.56],[-.38*w,h*.48],[-.16*w,h*.23],[0,0],
      [.094*w,.136*h],[.162*w,.164*h],[.32*w,h*.411],[.408*w,.44*h],[w,h]]
    const line=ridge(points,color)
    const spine=[[0,0],[-.038*w,.204*h],[.025*w,.383*h],[-.04*w,.332*h],[-.158*w,.55*h],[-.36*w,h]]
    shape(shade,[...line.filter(([a])=>a<=0),...spine])
    const crown=line.filter(([a])=>a>-.28*w&&a<.32*w)
    shape(light,[...crown,[.19*w,h*.285],[.195*w,h*.356],[.11*w,h*.203],[.145*w,h*.35],
      [.04*w,h*.169],[.028*w,h*.244],[-.006*w,.097*h],[-.075*w,.25*h],[-.08*w,.19*h],[-.137*w,h*.26]])
    shape('#9ad9ef66',[[.185*w,h*.32],[.322*w,h*.44],[.38*w,h*.55],[.27*w,h*.453],[.303*w,h*.559]])
    c.restore()
  }
  peak(1408,410,444,'#3772a5','#225289','#a6dee3',-1)
  peak(784,425,414,'#488bb5','#226198','#a6dee3',1)
  peak(1592,343,471,'#29558d','#1b3271','#80d0e2',-1)
  peak(551,317,536,'#286499','#1b3b7a','#ace5eb',1)
  ridge([[0,413],[244,494],[456,568],[627,548],[868,640],[972,645],[1111,604],
    [1209,615],[1443,541],[1657,526],[1920,439]],linear(465,682,'#1b2e69','#3e77a4'),12)
  ridge([[0,492],[274,551],[540,638],[721,643],[970,687],[1080,667],[1321,635],
    [1427,611],[1640,566],[1920,538]],'#172f63',23)
  ridge([[0,562],[166,564],[334,627],[410,642],[722,686],[1250,694],[1534,635],[1712,629],[1920,577]],'#0c214c',42)

  // Mirror the painted ridgeline, refracting each reflected scanline a little.
  const reflection=document.createElement('canvas')
  reflection.width=W; reflection.height=lake
  reflection.getContext('2d').drawImage(canvas,0,0)
  rect(0,lake,W,H-lake,'#163976')
  for(let y=lake;y<H;y++){
    const depth=(y-lake)/(H-lake)
    const offset=(1+depth*6)*(between(-1.7,1.7)+sin(y*.4))
    const src=lake-1-(y-lake)*1.342
    c.drawImage(reflection,18+offset,src,1884,1,0,y,W,1)
  }
  rect(0,lake,W,H-lake,linear(lake,H,'#26499940','#1143895c','#0c2168a6'))
  rect(0,lake,W,1,'#54abd0')
  for(let i=0;i<1050;i++){
    const x=random()*W,y=between(lake+1,H),w=between(6,92),h=between(.52,2.6)
    rect(x,y,w,h,random()>.43?'#77dce731':'#091c5d46')
  }
  for(let i=0;i<178;i++){
    const y=between(lake+2,980),x=moonX+between(-1,1)*between(5,91)
    rect(x,y,between(2,34),between(.7,2.7),random()>.61?'#d9faf286':'#9af6e45a')
  }

  // Near banks and layered evergreen silhouettes.
  ridge([[0,693],[174,677],[267,722],[373,738],[477,749],[614,790]],'#11255a',58,.6,
    [[661,795],[555,798],[571,803],[480,812],[523,819],[431,826],[379,850],[216,895],[0,912]])
  ridge([[1438,813],[1631,756],[1729,698],[1814,670],[1920,629]],'#111e51',48,.6,
    [[1920,936],[1734,922],[1497,884],[1614,872],[1448,832],[1496,828],[1379,821]])
  for(const [x,y,h] of [[246,739,174],[341,762,128],[405,761,71],[527,783,62],
    [1562,804,94],[1610,796,145],[1735,736,213],[1802,721,152]]) pine(x,y,h,'#112255')
  ridge([[0,774],[236,816],[440,976],[708,1097]],'#0a173b',82)
  ridge([[1240,1094],[1477,960],[1691,906],[1920,749]],'#0a173b',96)
  for(const [x,y,h] of [[25,873,624],[120,871,428],[200,912,330],[283,963,216],[382,1031,156],
    [1533,1032,183],[1600,1005,126],[1699,941,328],[1812,903,565],[1890,887,750]])pine(x,y,h,'#07132f')
  ridge([[0,875],[173,914],[438,1048],[669,1092]],'#07132f',41)
  ridge([[1339,1090],[1542,1037],[1730,945],[1920,885]],'#07132f',53)
  // The private studio uses WebP. Core glTF readers can display the JPEG.
  return {webp:canvas.toDataURL('image/webp',.92).split(',')[1],
          jpg:canvas.toDataURL('image/jpeg',.97).split(',')[1]}
}
