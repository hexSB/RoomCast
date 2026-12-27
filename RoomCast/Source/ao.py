# Bake small-scale ambient occlusion at the rest pose. The live face patches
# are excluded so expressions can move without a residual eyelid imprint.
import os,numpy as np,math
from mathutils.bvhtree import BVHTree
from mathutils import Vector
from pathlib import Path
f=open('readouts/bake.bin','rb')
n,m=np.fromfile(f,'<u4',2)
norm=np.fromfile(f,'<f4',n*6).reshape(-1,6)
faces=np.fromfile(f,'<u4',m*3).reshape(-1,3)
strength=np.fromfile(f,'<f4',n)
mask=np.fromfile(f,'<u1',n)
index=BVHTree.FromPolygons(norm[:,:3].tolist(),faces.tolist(),all_triangles=True)
N=40
rays=[]
for i in range(N):
    u=math.sqrt((i+.5)/N)
    a=2.39996323*i
    rays.append((math.cos(a)*u,math.sin(a)*u,math.sqrt(1-u*u)))
values=np.zeros(n)
for i,row in enumerate(norm):
    value=0
    if mask[i]:
        pos=Vector(row[:3]); no=Vector(row[3:]).normalized()
        x=no.orthogonal().normalized()
        y=no.cross(x)
        center=pos+no*.00115
        dist=.065 if pos.z>0 else .086
        for a,b,c in rays:
            hit=index.ray_cast(center,x*a+y*b+no*c,dist)[3]
            if hit is not None:value+=1-(hit/dist)**.62
    values[i]=value/N
edges=np.vstack((faces[:,(0,1)],faces[:,(1,2)],faces[:,(2,0)]))
a,b=edges.T
for i in range(2):
    total=np.bincount(a,values[b],minlength=n)+np.bincount(b,values[a],minlength=n)
    num=np.bincount(a,minlength=n)+np.bincount(b,minlength=n)
    values=(values*.69+.31*total/np.maximum(1,num))
shading=strength*np.clip(1-values*np.where(mask==1,.6,1.12),.28,1)
(Path(os.environ['OUT'])/'Studio'/'bounce.bin').write_bytes(np.rint(shading*255).astype('u1').tobytes())
print('Saved',n,'values',shading.mean())
