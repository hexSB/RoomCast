"""Meter-scale workstation study. Build into the current scene with build_desk()."""
from pathlib import Path
from math import pi, sin, cos, radians, sqrt, atan2
import mathutils
import bpy
from mathutils import Vector as V, Matrix, Euler
import runpy

ASSETS=Path(__file__).resolve().parent/'desk-src'
LAYOUT=runpy.run_path(str(ASSETS/'keymap.py'))
ORIGIN=(0,0,0)
UP=(0,0,1)
FRONT=(90,0,0)
SIDE=(0,90,0)
def T(p=ORIGIN,rot=ORIGIN):
    return Matrix.Translation(p) @ Euler(tuple(map(radians,rot))).to_matrix().to_4x4()

def rgb(s):
    def ch(i):
        c=int(s[i:i+2],16)/255
        return c/12.92 if c<=.04045 else ((c+.055)/1.055)**2.4
    return (ch(0),ch(2),ch(4),1)

def finish(name,c,rough=.48,metal=0,emit=0,image=None,alpha=1):
    m=bpy.data.materials.new('Desk · '+name)
    m.diffuse_color=(*rgb(c)[:3],alpha)
    m.use_nodes=True
    n=m.node_tree;b=n.nodes.get('Principled BSDF')
    b.inputs['Base Color'].default_value=rgb(c)
    b.inputs['Roughness'].default_value=rough
    b.inputs['Metallic'].default_value=metal
    b.inputs['Alpha'].default_value=alpha
    if alpha<1:m.surface_render_method='BLENDED';m.use_backface_culling=True
    if emit:
        b.inputs['Emission Color'].default_value=rgb(c)
        b.inputs['Emission Strength'].default_value=emit
    if image:
        tex=n.nodes.new('ShaderNodeTexImage')
        tex.image=bpy.data.images.load(str(ASSETS/image),check_existing=True)
        tex.location=(-420,120)
        if not emit or name.startswith('Key'):
            n.links.new(tex.outputs[0],b.inputs['Base Color'])
        if emit:n.links.new(tex.outputs[0],b.inputs['Emission Color'])
    return m

class Part:
    """Group related subparts in local space, sharing material slots and a UV map."""
    def __init__(self,name,tr=None):
        self.name=name; self.tr=tr or T()
        self.v=[];self.n=[];self.uv=[];self.f=[];self.m=[];self.mids=[]
    def vert(self,mat,p,n,uv=(0,0)):
        self.v.append(mat@V(p)); self.n.append(mat.to_3x3()@V(n));self.uv.append(uv)
        return len(self.v)-1
    def face(self,ids,m):
        if m not in self.m:self.m.append(m)
        self.f.append(ids);self.mids.append(self.m.index(m))
    def strip(self,a,b,m,closed=True):
        for i in range(0 if closed else 1,len(a)):
            self.face([a[i-1],a[i],b[i],b[i-1]],m)
    def mesh(self):
        me=bpy.data.meshes.new(self.name); me.from_pydata(self.v,[],self.f)
        for m in self.m:me.materials.append(m)
        me.polygons.foreach_set('material_index',self.mids)
        me.polygons.foreach_set('use_smooth',[True]*len(self.f))
        uv=me.uv_layers.new(name='UVMap')
        uv.data.foreach_set('uv',[s for face in self.f for i in face for s in self.uv[i]])
        me.update()
        me.normals_split_custom_set_from_vertices(self.n)
        obj=bpy.data.objects.new(self.name,me)
        COLLECTION.objects.link(obj)
        obj.matrix_world=self.tr
        return obj

    def block(self,p,size,m,fil=.001,rot=ORIGIN,corner=None,steps=2,top=None,uv=(0,0,1,1),taper=0,cut=None):
        a,b,h=[v/2 for v in size]
        tr=T(p,rot)
        r=min(corner if corner is not None else fil*1.3,min(a,b)-taper)
        e=min(fil,r*.93,h*.93)
        # Four tangent rings, with an extra highlight ring on broad rolled edges.
        rings=[(e,-h,0,-1,0)]
        if e>.002:rings.append((e*.293,-h+.293*e,.707,-.707,0))
        rings.extend([(0,-h+e,1,0,0),(0,h-e,1,0,taper)])
        if e>.002:rings.append((e*.293,h-.293*e,.707,.707,taper))
        rings.append((e,h,0,1,taper))
        prev=None
        for k,(inset,z,w,nz,shrink) in enumerate(rings):
            ids=[]
            for c,(sx,sy) in enumerate([(1,1),(-1,1),(-1,-1),(1,-1)]):
                for i in range(steps+1):
                    ang=(c+i/steps)*pi/2;dx=cos(ang);dy=sin(ang)
                    x=sx*(a-r-shrink)+(r-inset)*dx
                    y=sy*(b-r-shrink)+(r-inset)*dy
                    uu=uv[0]+uv[2]*(.5+.498*x/(a-e-shrink));vv=uv[1]+uv[3]*(.5+.498*y/(b-e-shrink))
                    ids.append(self.vert(tr,(x,y,z),(dx*w,dy*w,nz),(uu,vv)))
            if prev:self.strip(prev,ids,m)
            else:self.face(ids[::-1],m)
            prev=ids
        self.face(prev,top or m)

    def tube(self,p,r,h,m,rot=ORIGIN,n=20,edge=.00055):
        tr=T(p,rot) if isinstance(rot,tuple) else Matrix.Translation(p)@rot.to_4x4()
        e=min(r*.3,h*.45,edge)
        prev=None
        for rad,z,w,nz in [(r-e,-h/2,0,-1),(r,-h/2+e,1,0),(r,h/2-e,1,0),(r-e,h/2,0,1)]:
            ring=[]
            for i in range(n):
                a=2*pi*i/n
                ring.append(self.vert(tr,(rad*cos(a),rad*sin(a),z),(w*cos(a),w*sin(a),nz),(.5+.5*cos(a),.5+.5*sin(a))))
            if prev:self.strip(prev,ring,m)
            else:self.face(ring[::-1],m)
            prev=ring
        self.face(prev,m)
    def rod(self,a,b,r,m,n=12):
        a,b=V(a),V(b);v=b-a
        self.tube((a+b)/2,r,v.length,m,v.to_track_quat('Z','Y').to_matrix(),n)
    def wire(self,points,r,m,n=8,q=6,closed=False):
        pts=list(map(V,points)); count=len(pts)
        def pt(i):return pts[i%count] if closed else pts[max(0,min(count-1,i))]
        way=[]
        for i in range(count if closed else count-1):
            a,b=pt(i),pt(i+1);t1=(b-pt(i-1))*.45;t2=(pt(i+2)-a)*.45
            for j in range(q):
                t=j/q
                way.append(a*((2*t-3)*t*t+1)+b*((3-2*t)*t*t)+t1*(t*(t-1)**2)+t2*(t*t*(t-1)))
        if not closed:way.append(pts[-1])
        prev=None; u=None
        for j,p in enumerate(way):
            d=(way[(j+1)%len(way)]-way[j-1]).normalized() if closed else (way[min(j+1,len(way)-1)]-way[max(0,j-1)]).normalized()
            if u is None:u=d.orthogonal().normalized()
            v=d.cross(u).normalized();u=v.cross(d).normalized()
            ids=[]
            for i in range(n):
                normal=u*cos(i*pi*2/n)+v*sin(i*pi*2/n)
                ids.append(self.vert(Matrix.Identity(4),p+normal*r,normal))
            if prev:self.strip(prev,ids,m)
            else:
                start=ids
                if not closed:self.face(ids[::-1],m)
            prev=ids
        if closed:self.strip(prev,start,m)
        else:self.face(prev,m)
    def faceplate(self,p,w,h,m,rot=FRONT):
        tr=T(p,rot)
        self.face([self.vert(tr,((u-.5)*w,(v-.5)*h,0),UP,(u,v)) for u,v in [(0,0),(1,0),(1,1),(0,1)]],m)

def foundation():
    b=Part('01   /   White oak · desk')
    b.block((0,.6675,.756),(1.754,.735,.026),oak,.004,corner=.033,steps=8)
    b.block((0,.6675,.741),(1.729,.71,.005),edge,.0015,corner=.027,steps=6)
    b.block((0,.6675,.707),(1.588,.111,.062),black,.006)
    b.block((0,.6675,.702),(.719,.123,.053),carbon,.003)
    for s in [-1,1]:
        x=s*.787; y=.6675
        b.block((x,y,.724),(.126,.597,.029),carbon,.006,corner=.017)
        b.block((x,y,.561),(.094,.088,.32),black,.005)
        b.block((x,y,.413),(.098,.093,.024),carbon,.003)
        b.block((x,y,.243),(.082,.078,.397),carbon,.004)
        b.block((x,y,.052),(.099,.099,.034),black,.006)
        b.block((x,y,.029),(.092,.683,.035),black,.007,corner=.022,steps=5)
        for v in [.376,.959]:
            b.tube((x,v,.008),.034,.015,rubber,n=24,edge=.0025)
            for k in [-1,1]:b.tube((x+k*.041,v,.7075),.0055,.006,metal,n=6)
    b.block((0,.976,.698),(1.178,.095,.082),carbon,.006)
    b.mesh()
    foot=Part('02   /   Rocking footrest',T((0,.715,.077),(13,0,-4)))
    foot.block((0,0,0),(.46,.289,.04),black,.011,corner=.03,steps=5)
    foot.block((0,0,.020),(.44,.266,.009),rubber,.0035,corner=.022,steps=5)
    for i in range(-10,11):
        foot.block((0,.011*i,.025),(.411,.004,.003),rubber,.001,steps=1)
    foot.mesh()
    b=Part('02   /   Footrest · base')
    for x in [-.184,.184]:
        b.block((x,.715,.024),(.047,.286,.048),carbon,.009,corner=.017)
        b.tube((x,.715,.048),.047,.048,carbon,SIDE)
        b.tube((x,.715,.048),.020,.050,black,SIDE)
    b.mesh()

def vesa(pos,yaw,label,screen_mat,pillar):
    tr=T(pos,(0,0,yaw)); b=Part(label,tr)
    b.block((0,.009,-.004),(.597,.342,.018),black,.0035,FRONT,.009,steps=5)
    b.block((0,.022,0),(.532,.289,.018),carbon,.006,FRONT,.028,steps=4,taper=0)
    b.block((0,.034,0),(.368,.229,.014),carbon,.006,FRONT,.045,steps=5)
    b.block((0,.047,0),(.133,.124,.020),black,.003,FRONT,.008)
    for x in [-.05,.05]:
        for z in [-.05,.05]:b.tube((x,.058,z),.006,.004,metal,FRONT,n=6)
    for i in range(-18,19):
        b.block((i*.008,.041,.085),(.004,.026,.002),black,.0007,FRONT,steps=1)
    b.block((0,-.0007,-.168),(.59,.011,.002),carbon,.0007,FRONT)
    b.tube((.268,-.0022,-.168),.0016,.001,ice,FRONT,n=12)
    b.block((0,-.0019,-.168),(.022,.0016,.0006),metal,.00022,FRONT)
    b.faceplate((0,-.00015,0),.584,.3285,screen_mat)
    b.mesh()
    a=Part(label+' · positioning arm')
    base=V((pillar,.99,.777));head=tr@V((0,.092,0));elbow=V((pillar,.99,1.018))
    a.block((pillar,.99,.78),(.125,.091,.02),black,.006,corner=.024)
    a.tube((pillar,.99,.802),.038,.04,carbon,edge=.003)
    a.rod(base,elbow,.025,black,n=24)
    for p in [head,elbow]:
        a.tube(p,.034,.073,carbon,edge=.003)
        a.tube(p+V((0,0,.037)),.024,.003,black)
    mid=(head+elbow)*.5
    d=head-elbow; yaw2=atan2(d.y,d.x)*180/pi;pitch=-atan2(d.z,sqrt(d.x*d.x+d.y*d.y))*180/pi
    a.block(mid,(d.length,.055,.062),black,.009,(0,pitch,yaw2),.021,steps=4)
    a.rod(tr@V((0,.05,0)),head,.029,carbon)
    a.wire([tr@V((.06,.047,-.07)),tr@V((.055,.11,-.13)),elbow-V((0,0,.064)),(pillar,1.025,.813),(pillar,1.053,.751),(pillar,.993,.68)],.005,rubber)
    a.mesh()

def keyboard(b,small=False):
    p=.0183 if small else .019
    xcount=15 if small else 16
    w=xcount*p+.01
    h=p*6+.008
    b.block((0,0,.001 if small else .009),(w,h,.003 if small else .018),black if small else white,.001 if small else .003,corner=.008,steps=4)
    if not small:b.block((0,0,.018),(w-.006,h-.007,.0025),rim,.001,corner=.006)
    for i,(row,sizes) in enumerate(zip(LAYOUT['ROW'],LAYOUT['SIZE'])):
        left=-xcount*p/2
        for j,(legend,width) in enumerate(zip(row,sizes)):

            if small and j==len(row)-1:continue
            x=left+width*p/2;y=(2.5-i)*p
            left+=width*p
            b.block((x,y,.0031 if small else .0215),(p*width-.00135,p-.0014,.002 if small else .007),carbon if small else white,.00058 if small else .00096,corner=.0022,steps=2,top=darkkeys if small else keys,uv=(j/16,1-(i+1)/6,1/16,1/6),taper=.00022 if small else .001)
    if not small:
        b.tube((.1422,.0475,.026),.0071,.004,metal,n=28,edge=.0008)
        b.tube((.1422,.0475,.0281),.0056,.0008,amber,n=28)

def notebook():
    tr=T((-.456,.577,.942),(27,0,33)); hinge=tr@V((0,.12,.006))
    b=Part('05   /   Graphite notebook · deck',tr)
    b.block((0,0,-.007),(.353,.242,.016),aluminum,.003,corner=.013,steps=5)
    b.block((0,-.07,.0011),(.148,.083,.0011),metal,.00038,corner=.005,steps=3)
    b.block((0,-.07,.00163),(.146,.081,.00085),aluminum,.00032,corner=.0044)
    b.tube((0,.116,.004),.005,.302,black,SIDE)
    for s in [-1,1]:
        b.block((s*.154,.042,.00105),(.014,.105,.001),carbon,.00045,corner=.003)
        for i in range(4):b.block((s*(.149+.0033*i),.042,.00161),(.0018,.101,.0004),aluminum,.00015,steps=1)
        b.block((s*.1765,.088,-.0065),(.014,.005,.0006),black,.0002,(90,0,s*90),.002)
    b.mesh()
    k=Part('05   /   Notebook · backlit keys',tr@T((0,.044,.001)));keyboard(k,True);k.mesh()
    b=Part('05   /   Notebook · crescent',T(hinge,(-7,0,33)))
    b.block((0,.004,.11),(.353,.225,.0081),aluminum,.0025,FRONT,.012,steps=6)
    b.block((0,-.0006,.111),(.351,.222,.0015),black,.00054,FRONT,.01,steps=6)
    b.faceplate((0,-.0015,.111),.34,.21,moon)
    b.block((0,-.0018,.214),(.043,.007,.0008),black,.0002,FRONT,.003)
    b.tube((0,-.0024,.214),.002,.0008,metal,FRONT,n=12)
    b.mesh()
    under=T((-.456,.577,.942),(0,0,33))
    b=Part('05   /   Aluminum riser',under)
    b.block((0,0,-.168),(.239,.179,.01),metal,.003,corner=.021,steps=4)
    for s in [-1,1]:
        p=(s*.083,-.066,-.155);q=(s*.083,.066,-.0095)
        b.block((s*.083,0,-.08225),(.029,.196,.014),aluminum,.003,(47.8,0,0))
        for c in [p,q]:b.tube(c,.014,.036,metal,SIDE)
        b.block((s*.083,-.089,-.067),(.04,.014,.021),metal,.002,(27,0,0))
        b.block((s*.083,-.113,-.055),(.04,.013,.028),metal,.002,(27,0,0))
        b.block((s*.083,0,-.022),(.043,.239,.012),metal,.003,(27,0,0))
    b.mesh()
    b=Part('05   /   Charging cable')
    b.block(tr@V((-.184,.086,-.007)),(.017,.013,.006),black,.0012,(27,0,33))
    b.wire([tr@V((-.190,.086,-.007)),tr@V((-.209,.086,-.007)),
            (-.688,.541,.943),(-.686,.560,.851),(-.670,.596,.795),
            (-.647,.649,.775),(-.620,.714,.772),(-.534,.895,.7722),
            (-.499,1.007,.7722),(-.488,1.044,.766),(-.486,1.053,.737),(-.44,1.002,.687)],.0032,rubber,q=10)
    b.mesh()

def mouse(p,angle,ivory=False):
    tr=T(p,(0,0,angle));b=Part('06   /   '+('Porcelain mouse' if ivory else 'Carbon mouse'),tr)
    hull=white if ivory else carbon; edge=aluminum if ivory else black
    b.block((0,0,.005),(.061,.110,.01),edge,.003,corner=.029,steps=7)
    # Variable elliptical sections. The higher rear fits the heel of the hand.
    form=[(-.057,.002,.015),(-.054,.016,.023),(-.048,.024,.029),(-.039,.029,.034),(-.025,.032,.038),(-.011,.032,.039),(.009,.030,.037),(.025,.030,.032),(.045,.031,.025),(.052,.029,.021),(.057,.022,.017),(.058,.002,.011)]
    prev=None;n=24
    for idx,(y,r,z) in enumerate(form):
        ring=[]
        for i in range(n):
            a=2*pi*i/n
            def point(v,ang):
                yy,rr,zz=v;t=sin(ang)
                return V((rr*cos(ang),yy,.011+(zz-.011)*t if t>0 else .011+.006*t))
            u=point(form[idx],a+.01)-point(form[idx],a-.01)
            v=point(form[min(idx+1,len(form)-1)],a)-point(form[max(0,idx-1)],a)
            ring.append(b.vert(T(),point(form[idx],a),v.cross(u).normalized()))
        if prev:b.strip(ring,prev,hull)
        else:b.face(ring,hull)
        prev=ring
    b.face(prev[::-1],hull)
    b.wire([(0,y,z+.00015) for y,r,z in form[5:]],.00044,rubber,n=5,q=3)
    b.block((0,.022,.032),(.011,.021,.003),black,.0012,(-13,0,0),corner=.004)
    b.tube((0,.022,.030),.0089,.0078,rubber,SIDE)
    b.tube((0,.022,.030),.0091,.0022,aluminum if ivory else metal,SIDE)
    b.tube((0,-.028,.03735),.0025,.0006,metal if ivory else ice,(15,0,0))
    for i in [-.011,.006]:
        b.block((-.0303,i,.017),(.0023,.016,.004),edge,.001,corner=.001)
    b.mesh()

def inputs():
    keys_part=Part('06   /   Ivory mechanical · 75%',T((0,.49,.769),(0,0,-3)))
    keyboard(keys_part);keys_part.mesh()
    for idx,(x,y,z,a,w,l,m) in enumerate([(.485,.522,.771,-24,.490,.391,tangerine),(.462,.543,.775,-22,.468,.380,berry)]):
        b=Part('06   /   Woven mat · '+['apricot','cerise'][idx],T((x,y,z),(0,0,a)))
        b.block((0,0,0),(w,l,.004),m,.0017,corner=.013,steps=5)
        if idx:
            pts=[]
            for i,(sx,sy) in enumerate([(1,1),(-1,1),(-1,-1),(1,-1)]):
                for j in range(7):
                    angle=(i+j/6)*pi/2
                    pts.append((sx*(w*.5-.013)+.009*cos(angle),sy*(l*.5-.013)+.009*sin(angle),.00205))
            b.wire(pts,.00052,stitch,n=6,q=1,closed=True)
            for i in range(3):b.block((w/2-.034+i*.004,-l/2+.021,.0021),(.002,.011,.00023),stitch,.00008,(0,0,-23),steps=1)
        b.mesh()
    mouse((.28,.49,.777),19)
    mouse((.605,.608,.777),28,True)

def microphone():
    b=Part('07   /   Low boom · clamp and linkage')
    base=V((.302,.987,.82)); joint=V((.468,.704,.823)); head=V((.449,.356,.87))
    b.block((base.x,base.y,.782),(.076,.095,.026),black,.005,corner=.017)
    b.block((base.x,1.045,.751),(.066,.022,.083),black,.005)
    b.block((base.x,.998,.718),(.066,.081,.019),black,.003)
    b.tube((base.x,.99,.729),.019,.027,metal)
    for p in [base,joint,head]:
        b.tube(p,.019,.052,carbon,edge=.002)
        b.tube(p+V((0,0,.027)),.011,.004,black)
        b.tube(p+V((0,0,.029)),.005,.002,metal,n=6)
    for a,c in [(base,joint),(joint,head)]:
        d=c-a;yaw=atan2(d.y,d.x)*180/pi;pitch=-atan2(d.z,sqrt(d.x*d.x+d.y*d.y))*180/pi
        b.block((a+c)/2,(d.length,.028,.033),black,.0038,(0,pitch,yaw),.012)
        b.block((a+c)/2-V((0,0,.014)),(d.length-.035,.016,.008),carbon,.002,(0,pitch,yaw))
    b.wire([(.302,1.041,.689),(.302,1.058,.787),base-V((0,0,.013)),joint-V((0,0,.019)),head-V((0,0,.022)),(.43,.338,.836),(.397,.359,.855)],.0029,black)
    b.rod((.449,.356,.87),(.38,.356,.87),.012,black)
    b.mesh()
    b=Part('07   /   Condenser · shock cradle',T((.38,.356,.86),(8,0,-37)))
    for s in [-1,1]:
        b.block((s*.038,0,.035),(.007,.021,.073),carbon,.003,corner=.003)
        b.tube((s*.037,0,.054),.010,.015,black,SIDE)
        b.tube((s*.045,0,.054),.0075,.002,metal,SIDE)
        b.tube((s*.046,0,.054),.004,.003,black,SIDE,n=6)
    b.block((0,0,.004),(.083,.022,.013),carbon,.003)
    b.block((0,0,.050),(.061,.043,.067),black,.009,corner=.015,steps=5)
    b.block((0,0,.112),(.061,.044,.070),carbon,.009,corner=.016,steps=5)
    b.block((0,0,.083),(.062,.045,.0055),black,.0013,corner=.014,steps=5)
    for i in range(-11,12):
        b.block((i*.00186,-.022,.111),(.00072,.001,.047),black,.00028,steps=1)
    for i in range(-11,12):
        b.block((0,-.0223,.111+i*.0021),(.041,.0008,.00068),black,.00025,steps=1)
    b.tube((0,-.023,.05),.011,.009,carbon,FRONT,n=24,edge=.0012)
    b.tube((0,-.026,.05),.009,.005,metal,FRONT,n=24)
    b.tube((0,-.022,.068),.0015,.002,ice,FRONT,n=12)
    b.wire([(-.039,-.018,.027),(-.028,-.029,.037),(0,-.032,.035),(.028,-.029,.037),(.039,-.018,.027),(.026,.028,.034),(-.026,.028,.034)],.00125,rubber,closed=True)
    b.mesh()

def fan(b,x,y,z,r,rot,glow):
    # Outward direction of local Z points towards the glass.
    tr=T((x,y,z),rot)
    b.tube(tr@V((0,0,-.008)),r,.016,black,rot,n=40,edge=.002)
    b.tube(tr@V((0,0,.0006)),.935*r,.003,glow,rot,n=48,edge=.0007)
    b.tube(tr@V((0,0,.0025)),.805*r,.0025,carbon,rot,n=48)
    for i in range(9):
        ids=[]
        for theta,scale in [(0,.22),(.1,.48),(.32,.78),(.67,.745),(.59,.61),(.49,.37),(.5,.22)]:
            a=theta+i*pi*2/9
            ids.append(b.vert(tr,(r*cos(a)*scale,r*sin(a)*scale,.004),UP))
        b.face(ids,metal)
    b.tube(tr@V((0,0,.005)),r*.29,.003,glow,rot,n=24)
    b.tube(tr@V((0,0,.007)),r*.24,.003,black,rot,n=24)

def workstation():
    pos=T((.60,.733,0))
    b=Part('08   /   Tower · enclosure',pos)
    for x in [-.086,.086]:
        for y in [-.191,.191]:b.block((x,y,.013),(.04,.052,.026),rubber,.005)
    b.block((0,0,.075),(.225,.448,.101),black,.005)
    b.block((0,0,.485),(.225,.448,.023),carbon,.004)
    b.block((.104,0,.3),(.018,.447,.361),carbon,.003)
    for y in [-.216,.216]:
        b.block((0,y,.3),(.224,.016,.354),black,.002)
        b.block((-.107,y,.3),(.012,.017,.367),carbon,.002)
    b.block((-.112,0,.301),(.421,.34,.002),glass,.00068,(90,0,-90),.009,steps=4)
    b.block((0,-.229,.26),(.220,.462,.012),carbon,.004,FRONT,corner=.007)
    b.block((0,-.236,.265),(.197,.436,.011),black,.003,FRONT,.01)
    for y in [-.196,.196]:
        for z in [.148,.453]:b.tube((-.114,y,z),.006,.005,metal,SIDE,n=8)
    for i in range(-12,13):
        b.block((.0069*i,.023,.497),(.0038,.328,.0015),black,.0006,steps=1)
    b.tube((.067,-.18,.497),.010,.003,ice)
    b.tube((.067,-.18,.499),.008,.003,black)
    for x in [0,-.025]:b.block((x,-.18,.497),(.013,.006,.002),black,.00054)
    b.mesh()
    b=Part('08   /   Tower · board, cooling & graphics',pos)
    for j,z in enumerate([.134,.273,.411]):
        fan(b,0,-.244,z,.064,FRONT,[magenta,purple,blue][j])
    for i in range(-14,15):
        b.block((i*.0066,-.252,.274),(.0016,.423,.0021),black,.00065,FRONT,steps=1)
    for zv in [.063,.485]:
        b.block((0,-.246,zv),(.194,.014,.009),black,.002)
    b.block((.079,.05,.303),(.012,.310,.31),black,.002)
    b.block((.057,.07,.354),(.042,.111,.111),carbon,.004)
    b.block((-.002,.058,.22),(.177,.29,.047),carbon,.006)
    b.block((-.095,.058,.224),(.012,.287,.045),black,.002)
    b.block((-.103,.038,.225),(.003,.165,.004),blue,.001)
    for i in range(32):b.block((-.093,-.080+.0086*i,.242),(.012,.004,.014),metal,.001,steps=1)
    for i in range(2):
        b.block((.041,-.04-i*.022,.371),(.068,.013,.146),carbon,.003)
        b.block((.007,-.04-i*.022,.371),(.006,.008,.132),[purple,blue][i],.0015)
    fan(b,-.014,.066,.362,.059,(0,-90,0),blue)
    fan(b,-.022,.176,.380,.049,(0,-90,0),magenta)
    for j,z in enumerate([.175,.292,.41]):fan(b,-.063,-.149,z,.055,(0,-90,0),[magenta,purple,blue][j])
    b.wire([(-.046,-.048,.24),(-.065,-.051,.174),(-.069,-.043,.131),(-.056,.009,.115)],.008,rubber)
    b.wire([(.02,.075,.364),(-.029,.043,.435),(.005,-.016,.458),(.012,-.18,.44)],.007,rubber)
    b.mesh()
    b=Part('08   /   Tower · umbilical')
    b.wire([(.65,.942,.328),(.65,1.016,.377),(.618,1.063,.508),(.58,1.034,.655),(.526,.984,.69)],.006,black)
    b.mesh()

def build_desk():
    global COLLECTION,oak,edge,black,carbon,metal,rubber,white,rim,aluminum,glass,tangerine,berry,stitch,keys,darkkeys,sunset,moon,aurora,blue,ice,purple,magenta,amber
    COLLECTION=bpy.data.collections.new('Workstation')
    bpy.context.scene.collection.children.link(COLLECTION)
    oak=finish('Quarter-sawn oak','d39f65',.42,image='oak.jpg')
    edge=finish('Chamfer','ac7049',.54)
    black=finish('Graphite','161922',.37,.12)
    carbon=finish('Carbon','2a2d37',.42,.19)
    metal=finish('Anodized edge','8b939f',.32,.72)
    rubber=finish('Rubber','191a25',.81)
    white=finish('Ivory','edece6',.36)
    rim=finish('Porcelain','bcb7b4',.41)
    aluminum=finish('Space grey','60616b',.34,.65)
    glass=finish('Smoked glass','504265',.16,.24,alpha=.25)
    tangerine=finish('Citrus weave','ff7041',.74)
    berry=finish('Raspberry weave','c93558',.76)
    stitch=finish('Satin piping','ed6b83',.53)
    keys=finish('Keycaps · chalk','f2f1e9',.46,image='alabaster.png')
    darkkeys=finish('Keycaps · backlit','282831',.43,emit=.59,image='graphite.png')
    sunset=finish('Screen · Violet Hour','060814',.33,emit=1.6,image='violet-hour.jpg')
    moon=finish('Screen · Crescent','060814',.33,emit=1.4,image='crescent.jpg')
    aurora=finish('Screen · Aurora','060814',.33,emit=1.77,image='aurora.jpg')
    blue=finish('RGB · ice','3fcaff',.3,emit=2.65)
    purple=finish('RGB · iris','9168ff',.3,emit=2.6)
    magenta=finish('RGB · orchid','e256ff',.3,emit=2.3)
    ice=finish('Power','89e8ff',.29,emit=2.2)
    amber=finish('Amber','ffb94e',.36,emit=.38)
    foundation()
    vesa((-.065,.803,1.073),4,'03   /   Primary',sunset,-.211)
    vesa((.499,.681,1.073),-29,'04   /   Secondary',aurora,.508)
    notebook()
    inputs()
    microphone()
    workstation()
    return COLLECTION
