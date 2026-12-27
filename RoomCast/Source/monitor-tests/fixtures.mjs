// Deterministic offline display fixtures. No external media, profiles or capture APIs.
import {chromium} from 'playwright'
import {mkdir, writeFile} from 'node:fs/promises'
import {join} from 'node:path'

const directory = process.argv[2]
if (!directory) throw Error('Usage: node monitor-tests/fixtures.mjs <directory>')
await mkdir(directory, {recursive:true})
const browser = await chromium.launch({channel:'chrome', headless:true,
  args:['--disable-background-networking','--disable-extensions','--disable-sync','--no-first-run']})
try {
  const context = await browser.newContext({offline:true, permissions:[], viewport:{width:1440,height:810}})
  await context.route('**/*', route => route.abort())
  const page = await context.newPage()
  for (const display of [0,1]) for (const frame of [0,1]) {
    const jpeg = await page.evaluate(render, {display,frame})
    const name = join(directory, display + '-' + frame + '.jpg')
    await writeFile(name, Buffer.from(jpeg,'base64'))
    console.log(name)
  }
} finally {
  await browser.close()
}

function render({display,frame}) {
  const canvas = document.createElement('canvas')
  canvas.width = display===0?1392:1440
  canvas.height = display===0?900:810
  const c = canvas.getContext('2d')
  const {sin, cos, PI, abs, pow} = Math
  let seed = 729
  const rand = () => (seed = seed * 16807 % 2147483647) / 2147483647
  function box(x,y,w,h,color,r=0) {
    c.fillStyle=color; c.beginPath(); c.roundRect(x,y,w,h,r); c.fill()
  }
  function circle(x,y,r,color) {
    c.fillStyle=color; c.beginPath(); c.arc(x,y,r,0,2*PI); c.fill()
  }
  function text(x,y,str,size,color='#f6fffd',weight=600) {
    c.fillStyle=color; c.font=weight+' '+size+'px Arial'; c.fillText(str,x,y)
  }
  function grad(y1,y2,...colors) {
    const g=c.createLinearGradient(0,y1,0,y2)
    colors.forEach((s,i)=>g.addColorStop(i/(colors.length-1),s)); return g
  }
  function path(color, ...points) {
    c.fillStyle=color; c.beginPath()
    for(let i=0;i<points.length;i+=2) c.lineTo(points[i],points[i+1])
    c.closePath(); c.fill()
  }
  function line(color,width, ...points) {
    c.strokeStyle=color; c.lineWidth=width; c.lineJoin='round'; c.lineCap='round'; c.beginPath()
    for(let i=0;i<points.length;i+=2) c.lineTo(points[i],points[i+1])
    c.stroke()
  }
  function glow(x,y,r,color) {
    const g=c.createRadialGradient(x,y,0,x,y,r)
    g.addColorStop(0,color); g.addColorStop(1,color.slice(0,7)+'00')
    circle(x,y,r,g)
  }
  function pine(x,y,h,color,lit) {
    c.save(); c.translate(x,y); c.scale(h/100,h/100)
    path(color,-2,0,0,-100,2,0)
    for(let i=0;i<5;i++){
      const w=6+3*i, b=-75+i*16
      path(color,-w,b,0,b-28,w,b,3,b-3,0,b,-4,b-3)
      if(lit)path(lit,-w,b,0,b-28,-2,b-9,-5,b-6,-4,b-3)
    }
    c.restore()
  }
  function lake() {
    // The artwork is painted in its own 1120 by 704 workspace.
    box(0,0,1120,704,grad(0,367,'#008da7','#20d9ca','#a3f0d2','#fff2b0'))
    glow(680,158,245,'#ffffb3db')
    circle(680,158,106,'#feffd341')
    circle(680,158,89,grad(61,246,'#fffde0','#ffdd76'))
    for(let k=0;k<15;k++) {
      let x=1100*rand(),y=50+182*rand()
      box(x-90,y,64+rand()*190,2+rand()*7,'#f0fff671',9)
    }
    for(const [x,y,s] of [[84,110,1.1],[456,164,.8],[959,85,.8],[773,205,.66]]) {
      c.save(); c.translate(x,y); c.scale(s,s)
      path('#fff9d4', -119,0,-66,-8,-48,-19,-25,-21,-3,-44,22,-48,37,-39,57,-17,83,-15,99,-7,147,0)
      box(-181,3,242,4,'#fff9d4ba',6); c.restore()
    }
    for(const [x,y,s] of [[479,91,1.3],[430,67,.8],[498,50,.71],[793,125,.83]]) {
      const a=frame*6
      line('#11576d',3,x-15*s+a,y-5*s,x+a,y+4*s,x+10*s+a,y-9*s)
    }
    // Distant peaks, snow, foothills and forested islands.
    path('#72c4b6',0,405,0,161,190,135,476,282,566,230,589,237,654,195,814,303,1064,132,1120,198,1120,415)
    path('#3aa6a6',0,395,0,171,116,213,276,74,309,120,342,129,502,270,588,313,649,307,779,221,810,224,928,132,1120,251,1120,421)
    path('#198797',0,407,0,242,167,155,276,74,245,181,306,265,272,252,459,370,710,344,928,132,1011,260,1120,271,1120,420)
    path('#ffffde',163,173,276,74,309,120,342,129,429,205,352,167,362,186,276,141,248,184,247,145,206,177,225,150)
    path('#a5e5d8',163,173,276,74,247,145,206,177,225,150)
    path('#fff4cf',810,224,928,132,1032,196,925,171,907,200,895,186)
    path('#0c727f',0,397,0,133,80,228,131,238,198,284,260,289,377,351,544,396,700,390,827,295,902,284,1068,161,1120,150,1120,420)
    path('#59b75a',0,311,212,321,386,379,539,398,0,430)
    for(let i=0;i<175;i++){
      const x=1120*rand(), h=abs(x-592)*.40
      pine(x,413,.85*h+rand()*.45*h,rand()>.6?'#08746a':'#095c68')
    }
    box(0,403,1120,320,grad(403,704,'#a4fbd8','#24d8c4','#00aab4','#007d99'))
    path('#117b7a7a',0,403,503,403,456,419,301,425,381,431,253,437,319,454,123,461,203,475,0,485)
    path('#128d866d',1120,403,692,403,763,415,750,421,900,431,837,441,1120,477)
    for(let i=0;i<330;i++) {
      let x=1120*rand(), y=404+rand()*289
      box(x,y,5+rand()*66,1+rand()*3,abs(x-626)<rand()*148?'#fff9badd':rand()>.3?'#dbffe77b':'#0357635c',5)
    }
    path('#063e4d',0,444,0,352,143,375,222,397,307,409,365,436,292,445)
    path('#b1e55d',0,404,45,366,190,375,262,392,287,406,343,425,270,418,172,397,72,423)
    for(const x of [26,45,112,146,245,275]) pine(x,402,56+rand()*118,'#0d5954','#1f8a51')
    // Warm boathouse on the shaded bank.
    box(146,358,77,32,'#ffbe6c')
    path('#fff3cd',145,391,145,352,166,330,187,353,187,391)
    path('#fb5425',165,329,214,329,237,357,187,357)
    line('#933b2a',5,137,359,165,327,190,357,235,357)
    box(159,367,14,24,'#14455a')
    box(195,364,18,16,'#14455a')
    box(209,312,8,22,'#cf663b')
    for(const [x,y,s] of [[808,463,.32],[548+frame*12,548,1.08]]) {
      c.save(); c.translate(x,y); c.scale(s,s)
      box(-75,12,167,5,'#fbffcc',4); box(-52,24,83,4,'#10547799',4)
      path('#0e3752',-64,-10,77,-10,52,6,-38,6)
      box(5,-142,4,136,'#133957')
      path('#fffce1',-62,-19,1,-137,1,-19)
      path('#ff6637',15,-19,15,-126,67,-19)
      path('#ffb951',15,-19,15,-126,29,-41,61,-19)
      path('#ff592c',7,-142,7,-129,-26,-135)
      c.restore()
    }
    // Foreground trees and meadow.
    path('#064a52',0,704,0,513,117,545,253,621,541,704)
    path('#008355',0,704,0,615,151,542,274,629,453,666,567,696,624,704)
    path('#bfea57',0,704,0,646,147,603,230,643,334,652,502,690,652,704)
    path('#03434a',1120,704,668,704,751,661,920,574,1008,503,1120,451)
    path('#78cd46',1120,704,706,704,785,678,839,637,977,577,1120,452)
    for (const [x,y,h] of [[46,646,460],[116,613,290],[186,633,169],[964,589,204],[1032,560,347],[1100,630,540]]) pine(x,y,h,'#02384a','#087557')
    path('#00704c',1120,704,792,704,1032,619,1120,554)
    for(let i=0;i<150;i++) {
      const x=1120*rand(), d=abs(x-582),y=710-rand()*(d*.37-52)
      if(y>698 || y<705-(d-75)*.20) continue
      const h=6+rand()*23
      line('#00704c',3,x,y,x+3,y-h)
      circle(x+3,y-h,2+5*rand(),rand()>.25?'#ffdc4d':'#fff9c9')
    }
  }
  function studio() {
    const mint='#74efc2', ink='#152b31', soft='#a7b7c0'
    c.scale(canvas.width/1440,canvas.width/1440)
    box(0,0,1440,934,'#101c25')
    box(0,0,1440,64,ink)
    path(mint,23,43,42,15,60,43,49,43,42,32,35,43)
    text(74,42,'Grove',27)
    text(222,40,'File      Edit      View',20,soft)
    text(622,41,'Emerald Bay',23)
    text(782,41,'86%',20,soft)
    box(1280,12,138,41,mint,11); text(1314,40,'Export',21,ink)
    c.save(); c.translate(86,85); c.beginPath(); c.rect(0,0,1120,704); c.clip()
    lake(); c.restore()
    box(12,86,58,509,ink,14)
    box(17,96,48,48,mint,11)
    const tools=['↖','✎','✤','◐','T','◇','⊞','＋','−']
    tools.forEach((v,i)=>text(29,129+54*i,v,26,i?'#ebf4fa':ink))
    circle(40,650,21,'#1a5f7a'); circle(34,638,21,mint)
    box(1222,85,205,704,ink,14)
    text(1240,126,'Palette',24)
    const palette=['#fffcc6','#ffdb51','#ffaf62','#fc6933','#acdc63','#84d243','#46cca1','#2be8cd','#017876','#09576c','#0b3b4e','#00263d']
    palette.forEach((color,i)=>box(1241+i%4*43,147+Math.floor(i/4)*45,36,36,color,10))
    text(1240,334,'Opacity',18,soft);text(1368,334,'85%',17)
    box(1242,356,164,6,'#54706e',7); box(1242,356,134,6,mint,7); circle(1376,359,9,'white')
    box(1238,397,166,1,'#476165')
    text(1240,440,'Layers',24)
    for(const [i,label] of ['Garden','Sails','Lake','Peaks','Sky'].entries()){
      const y=457+61*i
      if(i===1)box(1230,y,189,54,'#356765',9)
      box(1242,y+7,44,39,['#6ccb66','#ff7647','#35c8d5','#218288','#91ead5'][i],5)
      path('#fffcd9cd',1247,y+39,1264,y+12,1280,y+39)
      text(1299,y+34,label,18)
      circle(1397,y+26,5,mint)
    }
    const x=724+frame*30,y=518-frame*10
    path('#fff',x-3,y-6,x+35,y+20,x+19,y+23,x+8,y+38)
    path('#123248',x,y,x+28,y+19,x+16,y+21,x+9,y+31)
    box(13,812,1414,95,ink,14)
    text(39,867,'Swatches',22)
    palette.forEach((color,i)=>box(175+i*100,831,91,56,color,7))
  }
  function dusk() {
    box(0,0,1440,810,'#121227')
    c.save(); c.beginPath(); c.rect(16,80,1408,375); c.clip()
    box(0,80,1440,375,grad(80,350,'#1e146f','#6222d1','#bf49eb','#ff7f9f'))
    for(let i=0;i<250;i++) {
      const x=rand()*1440, y=rand()*230+80, r=rand()*1.3
      circle(x,y,r,'#e3f5ffcc')
      if (r>1.26) {
        line('#fff',1,x-4,y,x+4,y); line('#fff',1,x,y-5,x,y+5)
      }
    }
    glow(720,250,310,'#ff4799')
    c.save()
    c.beginPath(); c.arc(720,256,139,0,2*PI); c.clip()
    const sun=grad(116,347,'#fffbba','#ffbf70','#ff5c90','#ff38cc')
    box(576,114,288,113,sun)
    for(let i=0;i<10;i++)box(576,229+i*14,288,12-i,sun)
    c.restore()
    for(let i=0;i<42;i++) {
      const x=rand()*1500, y=rand()*130+173
      if(abs(x-710)>190)box(x-74,y,60+rand()*176,rand()*4+1,'#ffadde69',8)
    }
    for(let l=0;l<3;l++){
      const pts=[0,350], hl=[]
      for(let x=0;x<=1480;x+=31) {
        const h=abs(x-720)*(.25-.053*l)
        const y=Math.min(351,350-h*(.58+rand()*.25+.23*sin(x*.021+l*9)+.15*cos(x*.047))+l*13)
        pts.push(x,y)
        hl.push(x,y)
      }
      path(['#7a36cb','#5124a7','#21145e'][l],...pts,1480,350)
      line(['#dd58ee','#864cef','#2e7dfe'][l],2,...hl)
    }
    box(0,350,1440,106,grad(350,451,'#5a30c7','#2815a3','#170b49'))
    glow(719,360,149,'#ff289eaa')
    for(let x=-5000;x<6000;x+=163)line('#6861f9bd',1.6,720+(x-720)*.026,350,x,460)
    for(let i=0;i<11;i++)box(0,350+pow(i,2)*1.2,1440,1.4,'#a66affbf')
    for(let i=0;i<42;i++){
      const w=rand()*122
      box(720-w/2+rand()*76-33,351+rand()*51,w,rand()*3,'#ffc2b969')
    }
    line('#ef8bf5',3,0,350,1440,350)
    c.restore()
    const lilac='#cfbcff', edge='#363458'
    box(0,0,1440,64,'#21203e')
    for(let i=0;i<5;i++){
      const h=[18,31,46,28,18][i]
      box(24+i*9,32-h/2,6,h,i<3?'#ff85f4':'#74e9ff',4)
    }
    text(83,42,'Pulse',28)
    text(232,40,'Project      Clip      View',19,lilac)
    text(615,42,'Neon Horizon',23)
    text(1147,42,'1080p',19,lilac)
    box(1279,12,139,41,'#b89bff',11); text(1316,40,'Export',21,'#231742')
    box(16,455,1408,61,'#242140')
    text(36,495,'00:00:0'+(frame?'4:03':'3:24'),23,'#7deaff')
    line('#b7accf',4,659,477,659,494)
    path('#e4d9ff',678,475,678,497,661,486)
    box(708,475,8,23,'white',1); box(722,475,8,23,'white',1)
    line('#b7accf',4,779,477,779,494)
    path('#e4d9ff',759,475,759,497,777,486)
    text(1122,493,'Stereo',19,lilac)
    for(let i=0;i<25;i++)for(let j=0;j<2;j++){
      box(1205+i*8.1,475+j*13,6,10,i>16+j*3+frame*3?edge:i>19?'#ffe778':'#69e8ba',2)
    }
    const tracks=['Footage','Rhythm','Bass','Atmosphere']
    const colors=['#e390ff','#70ecff','#97a5ff','#fc81ce']
    const beds=['#563290','#0c5374','#31338b','#762a76']
    for(let i=0;i<42;i++){
      const x=196+i*30
      box(x,544,1,i%4?249:252,i%4?'#252640':'#464066')
      if(i%4===0)text(x+4,539,'0:'+String(i/4).padStart(2,'0'),16,'#b9acd7')
    }
    for(let i=0;i<4;i++){
      const y=551+i*62
      box(16,y,171,56,'#23213e',7); box(16,y,5,56,colors[i],3)
      text(35,y+35,tracks[i],21)
      const clips=[[[0,550],[557,641]],[[80,405],[510,525],[1042,160]],[[0,253],[268,650],[930,260]],[[170,365],[541,362],[920,200]]][i]
      for (const [left,w] of clips){
        const x=196+left
        box(x,y,w,56,beds[i],6); box(x+4,y,w-8,3,colors[i],3)
        if (i===0) {
          const count=Math.round(w/80), stride=(w-6)/count
          for(let n=0;n<count;n++) c.drawImage(canvas,307,80,826,375,x+4+stride*n,y+6,stride-2,46)
        } else {
          for(let u=5;u<w-5;u+=3) {
            const a=pow(abs(sin(.021*u+i)*cos(.067*u+i)),.67)
            const h=1+(rand()*.52+.48)*(6+18*a)
            box(x+u,y+29-h,2,2*h,colors[i],2)
          }
        }
      }
    }
    const playhead=655+frame*42
    box(playhead,533,3,264,'#fff470')
    path('#fff470',playhead-9,522,playhead+12,522,playhead+12,535,playhead+1,546,playhead-9,535)
  }
  if (display === 0) studio()
  else dusk()
  return canvas.toDataURL('image/jpeg',.94).split(',')[1]
}
