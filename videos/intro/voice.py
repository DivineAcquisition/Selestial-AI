"""Voiceover for the intro film, line by line, with Kokoro (Apache-2.0, runs offline).

  pip install kokoro-onnx soundfile numpy
  python voice.py <models dir holding kokoro-v1.0.onnx and voices-v1.0.bin> [voice] [speed]

"Celestial" is on purpose: it is how the voice should read "Selestial" (tutorials/voice/voice.json).
Writes audio/voice/<line>.wav; score.py places them.
"""
import sys, json, numpy as np, soundfile as sf
from kokoro_onnx import Kokoro
M=sys.argv[1]
k=Kokoro(f'{M}/kokoro-v1.0.onnx',f'{M}/voices-v1.0.bin')
L=[
("s1a","A cleaner calls out."),("s1b","A new lead wants a price."),("s1c","A client needs to move Friday."),("s1d","And all of it lands on you."),
("s2","Meet Celestial. The AI office team for cleaning companies."),
("s3a","Hire the whole back office."),("s3b","Sales, dispatch, recruiting, and client care."),
("s4","Sales answers every inquiry, and quotes from the prices you publish."),
("s5a","When someone calls out, Dispatch texts your available cleaners, in your order."),("s5b","One tap, and the visit is covered."),
("s6a","Recruiter screens applicants, and books the interviews."),("s6b","Care answers client texts, straight from the visit record."),
("s7a","You set the rules."),("s7b","Anything past your limits waits for you."),
("s8a","Our team connects your tools and loads your prices."),("s8b","And every Monday, your team reports back."),
("s9","Celestial. Hire the whole back office."),
]
voice=sys.argv[2] if len(sys.argv)>2 else 'af_heart'; sp=float(sys.argv[3]) if len(sys.argv)>3 else 1.05
import os; os.makedirs('audio/voice',exist_ok=True)
tot=0
for i,t in L:
    a,sr=k.create(t,voice=voice,speed=sp,lang='en-us')
    idx=np.where(np.abs(a)>0.01)[0]; a=a[max(0,idx[0]-int(.02*sr)):idx[-1]+int(.12*sr)]
    a[-int(.05*sr):]*=np.linspace(1,0,int(.05*sr))
    sf.write(f'audio/voice/{i}.wav',a,sr); d=len(a)/sr; tot+=d; print(i,round(d,2),t)
print(voice,'total',round(tot,1))
