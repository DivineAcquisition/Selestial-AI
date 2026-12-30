"""The soft gradients behind the carousel slides and card headers. Writes k/*.jpg."""
import os; os.makedirs("k", exist_ok=True)
import numpy as np
from PIL import Image
def ramp(t,stops):
    xs=[s[0] for s in stops]; c=np.array([[int(s[1][i:i+2],16) for i in (1,3,5)] for s in stops],float); lin=(c/255)**2.2
    return np.stack([np.interp(t,xs,lin[:,k]) for k in range(3)],-1)**(1/2.2)*255
def field(seed,W,H,f,warp):
    r=np.random.default_rng(seed); x,y=np.meshgrid(np.linspace(0,W/H,W),np.linspace(0,1,H))
    def n(x,y,f,k):
        s=0
        for _ in range(k):
            a=r.uniform(0,2*np.pi); ff=f*r.uniform(.7,1.2); s=s+np.sin((np.cos(a)*x+np.sin(a)*y)*ff+r.uniform(0,6.28))
        return s/k
    wx=x+warp*n(x,y,2.4,3); wy=y+warp*n(x,y,2.4,3); v=n(wx,wy,f,3); return np.argsort(np.argsort(v.ravel())).reshape(v.shape)/v.size
rg=np.random.default_rng(1)
def save(name,seed,st,W,H,up,f,warp,g=3):
    im=ramp(field(seed,W,H,f,warp),st); im=np.array(Image.fromarray(im.clip(0,255).astype('uint8')).resize((W*up,H*up),Image.BICUBIC),float)
    im+=rg.normal(0,g,(H*up,W*up,1)); Image.fromarray(im.clip(0,255).astype('uint8')).save(f'k/{name}.jpg',quality=93)
A=[(0,'#1a0b4d'),(.18,'#3d17a8'),(.36,'#6838ef'),(.54,'#8e6df6'),(.7,'#b39eff'),(.86,'#cfc2ff'),(1,'#e2d9ff')]
B=[(0,'#1c0c56'),(.2,'#4a20c8'),(.42,'#7b52f7'),(.6,'#a78bff'),(.78,'#c6b6ff'),(1,'#e6deff')]
C=[(0,'#150839'),(.24,'#34129a'),(.48,'#5f2fe4'),(.68,'#9374f8'),(.85,'#bdaaff'),(1,'#dcd1ff')]
for k,p,seeds in [('a',A,(3,8,14,21)),('b',B,(31,6,17,40)),('c',C,(12,27,9,33))]:
    for i,s in enumerate(seeds): save(f'{k}{i+1}',s,p,968,780,2,3.4,.5)
H={'violet':['#4b22cf','#9a78ff','#e7d9ff'],'pink':['#9b4fd0','#f08cc8','#ffd9e6'],'mint':['#0f8f73','#5fd3a8','#d6f8e6'],'blue':['#2456c9','#6db4ff','#dcefff'],'gold':['#7d5cf0','#bba8ff','#eee8ff'],'coral':['#8a3fc4','#d59be8','#f5e4fb'],'plum':['#5a1f6e','#c86bb4','#ffd5dc']}
for i,(k,c) in enumerate(H.items()): save('h-'+k,50+i,[(0,c[0]),(.5,c[1]),(1,c[2])],440,184,4,3.0,.5,2)
