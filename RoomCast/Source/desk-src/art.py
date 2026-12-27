from PIL import Image,ImageDraw,ImageFont,ImageColor,ImageChops
from math import *
from random import *
from keymap import *
from pathlib import Path
import re
root=Path(__file__).resolve().parent
seed(902)
def mix(a,b,f):
    def rgb(a): return ImageColor.getrgb('#'+a) if isinstance(a,str) else a
    return tuple(round(x*(1-f)+y*f) for x,y in zip(rgb(a),rgb(b)))
def panel(w,h,stops):
    global im,d,W,H
    W,H=w,h;im=Image.new('RGB',(W,H));d=ImageDraw.Draw(im)
    for (u,a),(v,b) in zip(stops,stops[1:]):
        for y in range(u,v): d.line((0,y,W,y),fill=mix(a,b,(y-u)/(v-u)))
def disk(x,y,r,c): d.ellipse((x-r,y-r,x+r,y+r),c)
def star(x,y,r,c):
    d.polygon([(x-r,y),(x-.2*r,y-.2*r),(x,y-r*1.5),(x+.2*r,y-.2*r),(x+r,y),(x+.2*r,y+.2*r),(x,y+r*1.5),(x-.2*r,y+.2*r)],c)
def ridge(points,c,tree=0):
    def fractal(x,a,u,b):
        if abs(u-x)<4:return [(x,a)]
        m=(x+u)//2;z=(a+b)/2+uniform(-1,1)*abs(u-x)**.68
        return fractal(x,a,m,z)+fractal(m,z,u,b)
    line=[]
    for i in range(len(points)-1): line+=fractal(*points[i],*points[i+1])
    line.append(points[-1])
    d.polygon(line+[(line[-1][0],H),(line[0][0],H)],c)
    if tree:
        for x,y in line:
            if random()>.6: pine(x,y+6,uniform(.11,1)*tree,c)
    return line
def pine(x,y,h,c):
    d.line((x,y,x,y-h),c,max(1,int(h*.027)))
    for i in range(10):
        t=i/10; b=y-h+(.05+.75*t)*h; r=h*(.035+.115*t)*uniform(.8,1.25)
        for k in (-1,1):
            z=b+.11*h*uniform(.8,1.3)
            d.polygon([(x,b-.078*h),(x+k*r*.72,z-.03*h),(x+k*r,z),(x+k*r*.64,z-.005*h),(x+k*r*.73,z+.024*h),(x,z-.016*h)],c)
def clouds(y,clr,n):
    for i in range(n):
        x=randrange(W);u=y+uniform(-65,65);w=uniform(28,190);h=uniform(2,15)
        d.polygon([(x-w,u),(x-w*.26,u-h*.38),(x,u-h),(x+w*.4,u-h*.5),(x+w,u),(x+w*.3,u+h*.27)],clr)
def grain(am):
    global im
    n=Image.effect_noise(im.size,am).convert('RGB')
    im=ImageChops.add(im,n,1,-128)
panel(1920,1080,[(0,'233071'),(255,'825ea7'),(480,'ff8284'),(650,'ffc177'),(790,'ff9984'),(1080,'613f95')])
for i in range(180):
    x=randrange(W); y=randrange(375); r=random()
    disk(x,y,.55+r*1.2,mix(im.getpixel((x,y)),'fff6f0',uniform(.35,1)))
    if r>.95:star(x,y,r*5,'#ffe7d9')
clouds(283,'#ac6ba4',17);clouds(401,'#fc8b99',26)
for j,c in [(189,'#ff9882'),(169,'#ffb079'),(157,'#ffdb98')]:disk(1154,530,j,c)
for j in range(286):
    w=sqrt(150**2-(j-143)**2)
    d.line((1154-w,387+j,1154+w,387+j),mix('ff9676','ffed9e',j/295))
clouds(520,'#ffb98b',13)
for x,y,r in [(806,400,18),(743,355,11),(708,392,7),(838,370,9),(865,424,6)]:
    d.line([(x-r,y-r*.2),(x-.4*r,y-.1*r),(x,y+.35*r),(x+.4*r,y-.25*r),(x+r,y-r*.55)],'#652f69',max(2,int(r*.18)))
ridge([(0,534),(236,442),(441,527),(680,467),(898,625),(1111,658),(1345,544),(1463,571),(1670,420),(1920,539)],'#bd6284')
ridge([(0,470),(82,410),(330,576),(521,523),(813,683),(1130,710),(1296,686),(1558,540),(1624,565),(1873,500),(1920,477)],'#89588f')
ridge([(0,481),(280,671),(630,638),(930,753),(1273,746),(1468,670),(1574,691),(1920,508)],'#544989',18)
d.rectangle((0,750,W,1080),'#9d729d')
for y in range(750,1080):d.line((0,y,W,y),mix('df8396','504087',(y-750)/300))
for i in range(1500):
    y=randint(750,1080);x=randrange(W); c=choice(['#6d5494','#ee8490','#ffa485']) if abs(x-1154)>250 else choice(['#fc988b','#ffca8e','#ffa688'])
    d.line((x,y,x+randint(6,95),y),c,randint(1,3))
for i in range(145):
    x=gauss(1154,56);y=uniform(750,976)
    d.line((x-24,y,x+43,y),'#ffe1a1',randint(1,4))
ridge([(0,581),(435,724),(527,706),(848,815),(867,823),(687,843),(438,871),(0,1040)],'#383874',48)
ridge([(1920,622),(1678,705),(1550,697),(1380,778),(1238,826),(1560,857),(1920,906)],'#393371',42)
ridge([(0,715),(168,725),(457,876),(585,868),(792,944),(1051,978),(1315,939),(1560,930),(1642,836),(1920,726)],'#232554',73)
ridge([(0,712),(217,867),(575,950),(832,1090),(1294,1070),(1689,918),(1920,774)],'#151a42',84)
for x,y,h in [(77,861,615),(214,910,420),(295,937,354),(360,980,207),(1670,984,326),(1564,1040,205),(1811,878,538),(1910,860,414)]:pine(x,y,h,'#11183a')
grain(2.3);im.save(root/'violet-hour.jpg',quality=95,subsampling=0)
panel(1440,900,[(0,'091535'),(500,'2f4d93'),(710,'23bea9'),(900,'525ec5')])
for i in range(340):
    x=randrange(W);y=randrange(650)
    disk(x,y,uniform(.3,1.8),'#8fdaec')
    if i%20==0:star(x,y,5,'#9cedf6')
disk(779,327,128,'#faefd1');disk(822,296,115,'#233e79')
for start,end,v in [(235,550,1110),(350,250,520),(735,170,835),(1090,570,1240)]:
    for i in range(100):
        x=start+i*1.38;y=end-i*.64
        d.line((x,y,x+3,y-1),mix(im.getpixel((int(x),int(y))),'c9ffea',(i/101)**3),3)
ridge([(0,460),(147,600),(262,509),(584,669),(876,716),(1176,534),(1440,441)],'#25489c')
ridge([(0,618),(163,762),(551,711),(792,799),(1031,692),(1235,680),(1440,579)],'#192c67',45)
ridge([(0,655),(485,823),(675,846),(941,808),(1295,776),(1440,619)],'#0d1b42',66)
for x in [65,229,1225,1333,1398]: pine(x,863,uniform(264,539),'#0d1b42')
grain(2.5);im.save(root/'crescent.jpg',quality=95,subsampling=0)
def font(sz):return ImageFont.truetype('/System/Library/Fonts/Menlo.ttc',sz)
def label(x,y,s,c='#bacee7',sz=18):d.text((x,y),s,font=font(sz),fill=c,anchor='lt')
def box(x,y,w,h,c,r=0):d.rounded_rectangle((x,y,x+w,y+h),r,c)
panel(1920,1080,[(0,'131f32'),(1080,'131f32')])
box(0,0,1920,55,'#1c2c4a');box(0,55,68,1025,'#192841');box(68,55,306,1025,'#14253e')
for i,c in enumerate(['#ff7e89','#ffbd76','#45dacf']):disk(24+i*28,25,8,c)
for i in range(6):
    x,y=36,i*84+105;c='#95cefe' if i==0 else '#577fa8'
    if i==1: d.ellipse((x-16,y-18,x+7,y+5),outline=c,width=3);d.line((x+4,y+1,x+15,y+13),c,4)
    else:
        d.rounded_rectangle((x-13,y-15,x+13,y+15),5,outline=c,width=3)
        d.line((x-7,y-4,x+6,y-4),c,2);d.line((x-7,y+4,x+3,y+4),c,2)
label(870,15,'WAYFARER    /    SCENE',sz=20);label(92,82,'WORKSPACE')
for i,s in enumerate(['Wayfarer','  assets','  landscapes','  shaders','  source','    Aurora.ts','    Colours.ts','    Forest.ts','    Glacier.ts','    Horizon.ts','    Lighting.ts','    Map.ts','    Orbit.ts','    Particles.ts','    Streams.ts','    Trail.ts','  tests','  tools','  Project.json','  README.md']):
    x=97+(len(s)-len(s.lstrip()))*12;y=145+i*35;c='#55ced9' if i not in (1,2,3,4,16,17) else '#f6b365'
    if i==9:box(69,y-8,305,33,'#264979')
    box(x,y+1,14,11,c,2);label(x+25,y,s.strip(),sz=20)
for i,s in enumerate(['Horizon.ts','Trail.ts','Lighting.ts']):
    x=374+i*232;box(x,55,231,50,'#1a3555' if i==0 else '#172942'); label(x+17,73,'◆', '#78cff2');label(x+46,73,s);label(x+208,73,'×')
box(374,55,231,3,'#77ddf2');label(411,124,'Wayfarer   ›   source   ›   Horizon.ts','#6b91bf')
code="""import { Colour, Vec3, lerp } from './Lighting'
import { Sky, sunPath } from './Orbit'

const sunset = new Colour(255, 142, 126)
const indigo = new Colour(32, 45, 106)
const starlight = new Colour(162, 229, 255)

// Paint the horizon at the edge of the valley
export function horizon(sky: Sky, time: number) {
  const sun = sunPath(time)
  const height = Math.max(0, sun.y)
  const glow = Math.pow(height, 0.42)

  sky.tint = lerp(indigo, sunset, glow)
  sky.bloom = glow * 0.86
  sky.stars = starlight.scale(1 - glow)

  for (const ridge of sky.mountains) {
    ridge.colour = sky.tint.scale(ridge.depth)
    ridge.shadow = new Vec3(sun.x, height, sun.z)
  }

  return sky
}"""
box(1610,130,269,151,'#1e3451')
for i,s in enumerate(code.splitlines()):
    y=172+i*29;label(414,y,'%2d'%(i+1),'#537aa8',20)
    if i==13:box(464,y-6,1124,27,'#233b5e')
    x=489
    for token in re.findall(r"//.*|'[^']*'|\w+|\W",s):
        col='#bfdef6'
        if token in ['import','export','return','from','of','const','function','for','new']:col='#ed8fca'
        elif token[0].isupper() or token in ['horizon','scale','lerp','sunPath','max','pow']:col='#6ae7dc'
        elif token.startswith('//'):col='#6090ad'
        elif token[0].isdigit() or token.startswith("'"):col='#ffc781'
        elif token in ['sun','sky','height','glow','sunset','indigo','time']:col='#87bcff'
        if token.strip():
            d.text((x,y),token,font=font(23),fill=col,anchor='la')
            box(1640+(x-489)*.211,130+i*7,len(token)*2.56,4,col)
        x+=len(token)*13.85

box(374,881,1546,163,'#0e182b');label(404,901,'OUTPUT      TERMINAL     TESTS');box(536,927,90,3,'#6cd8e3')
label(411,950,'›  wayfarer  /  preview --scene dusk','#93d5fe',20);label(411,994,'✓  Compiled 28 modules in 196 ms','#75e8c5',20)
box(0,1044,1920,36,'#2d75cf');label(28,1055,'⑂   main    ↑  0    ↓  0','#ffffff');label(1440,1055,'Ln 14, Col 8     UTF-8    TypeScript','#ffffff')
im.save(root/'wayfarer.png')
for dark in [True,False]:
    panel(2048,768,[(0,'252833' if dark else 'f5f3ef'),(768,'252833' if dark else 'f5f3ef')])
    for i,row in enumerate(ROW):
        for j,s in enumerate(row):
            span=round(128*1.06*(SIZE[i][j]-.06))
            key=Image.new("RGB",(span,128),"#252833" if dark else "#f5f3ef")
            ImageDraw.Draw(key).text((span/2,63),s,font=font(44 if len(s)==1 else 35),fill='#edfaff' if dark else '#313a50',anchor='mm',stroke_width=1)
            im.paste(key.resize((128,128),Image.Resampling.LANCZOS),(128*j,128*i))
    im.save(root/('graphite.png' if dark else 'alabaster.png'))
print('Illustrations ready',flush=True)
def noise(w,h):
    n=Image.new('L',(w,h)); n.putdata([randint(0,255) for _ in range(w*h)])
    return n.resize((2048,1024),Image.Resampling.BICUBIC).tobytes()
waves=noise(8,14); wavy=noise(14,23);fib=noise(130,850);tint=noise(12,112);thin=Image.effect_noise((2048,1024),1.9).tobytes()
o=bytearray()
for i in range(2048*1024):
    y=i//2048
    t=y*.69+waves[i]*.083+wavy[i]*.013
    q=(tint[i]-128)*.038+(fib[i]-128)*.046+thin[i]-128+4*sin(t)+2*sin(t*2.9+sin(y*.11))
    o.extend((int(211+q),int(159+q),int(101+q)))
# Worn finish on the oak itself, shared by the camera plates and orbit.
oak=Image.frombytes('RGB',(2048,1024),bytes(o))
wear=Image.new('L',oak.size)
marks=ImageDraw.Draw(wear)
for x,y in [(145,804),(153,798)]:
    for start,end in [(8,73),(89,193),(213,327)]:
        marks.arc((x-43,y-51,x+43,y+51),start,end,fill=randint(22,43),width=2)
for _ in range(45):
    x,y=randrange(35,1950),randrange(735,1010)
    marks.line((x,y,x+randrange(5,44),y+randrange(-9,10)),fill=randint(12,32))
oak.paste('#704223',(0,0,*oak.size),wear)
oak.save(root/'oak.jpg',quality=95)
