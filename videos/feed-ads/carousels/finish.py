import sys
from concurrent.futures import ThreadPoolExecutor
from PIL import Image, ImageFilter
Image.MAX_IMAGE_PIXELS=None
N=[c+str(i) for c in 'abc' for i in range(1,5)]
def f(k):
    im=Image.open(f'k/raw-{k}.png').convert('RGB').resize((2160,2700),Image.LANCZOS).filter(ImageFilter.UnsharpMask(1.1,55,2)); im.save(f'k/{k}.png',optimize=False); return im.resize((1080,1350),Image.LANCZOS).filter(ImageFilter.UnsharpMask(.8,40,2))
with ThreadPoolExecutor(3) as e: T=list(e.map(f,N))
s=Image.new('RGB',(4*1080+120,3*1350+120),'#c9c4d6')
for n,t in enumerate(T): s.paste(t,((n%4)*1120,(n//4)*1410))
s.save('k/all.png')
