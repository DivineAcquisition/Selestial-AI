import sys; sys.path.insert(0, "../..")
from band import *; from lines import LINES
VO = dict(a1=.5, a2=2.45, b1=4.8, b2=7.4, c1=9.2, c2=11.5, c3=15.2, c4=18.55, d1=22.9, d2=26.95, e1=31.35, f1=35.2, f2=37.35, g1=42.1, g2=46.3, h1=51.6, h2=54.55)
prog = [G, D, Em, C, G, D, Em, C, Am, C, G, Dsus, Em, C, G, D, Em, C, G, D, Em, C, Dsus]
song = {8 + 2 * i: c for i, c in enumerate(prog[:22])}
b = Band(60, song, 8, 8, 51, soft=((22, 26), (30, 35)), lift=((42, 51),), rest=(21.5, 34.5, 41.5, 50.5), low=LOW,
  tune=[(18.0, 79), (18.5, 83), (19.0, 86), (31.5, 74), (32.0, 79), (32.5, 83), (33.0, 91), (42, 79), (42.5, 83), (43, 86), (44, 83), (44.5, 86), (45, 91), (46, 86), (46.5, 91), (48, 83), (49, 86), (50, 88)])
def buzz(d=.34): t = T(d); return np.tanh(3 * np.sin(2 * np.pi * 148 * t)) * (np.sin(2 * np.pi * 24 * t) > -.2) * env(len(t), .01, .05) * .5
put(b.fx, click(), .57, .9); put(b.fx, popfx(180, .7, .12), .57, .5); put(b.fx, filt(buzz(), 900), 1.95, .75); put(b.fx, filt(buzz(), 900), 2.38, .55); b.fly(1.15); put(b.fx, boom(), .0, .4)
b.cut(4.4, 9.1, 18.4, 22.45, 26.5, 34.75, 41.5); b.pops([4.85, 5.0], 420); put(b.fx, whoosh(.4, 500, 3000, .8), 5.35, .3); put(b.fx, popfx(240, .8, .14), 5.68, .7); put(b.fx, rise(1.1), 6.3, .34); put(b.fx, whoosh(.7, 400, 6500, .3), 7.36, .8); put(b.fx, boom(), 7.4, .55); b.chime(8.1, 74, 79, 83)
b.pops([10.2, 10.33, 10.46]); b.pops([12.15, 12.25, 12.35, 12.95, 13.05, 13.15, 13.8, 13.9, 14.0], 640, 30, .13); put(b.fx, whoosh(.8, 700, 6000, .7), 15.4, .5); b.chime(16.15, 83, 88, g=.2); put(b.fx, whoosh(.6, 900, 7000, .7), 16.95, .4); b.cheer(17.5); put(b.fx, boom(), 18.75, .6); b.chime(19.05, 79, 83, 86, 91)
b.pops([23.15, 24.52, 25.4], 420, 90, .28); [put(b.fx, click(), 23.8 + i * .13, .16) for i in range(5)]; b.pops([27.1, 27.2, 27.3, 27.4], 500, 60); [b.chime(27.9 + i * .34, 83 + [0, 3, 5, 8][i], g=.2, pan=-.4 + .25 * i) for i in range(4)]
put(b.fx, rise(1.6), 29.5, .4); put(b.fx, whoosh(1.4, 220, 5200, .5), 30.7, .8); [put(b.fx, click(), 31.4 + 1.45 * (i / 15) , .10) for i in range(15)]; b.chime(32.88, 79, 83, 86, 91); put(b.fx, shimmer(2.0), 32.9, .7)
b.tap(37.74, 38.99); b.chime(37.95, 83, 88, g=.16); b.chime(39.2, 79, 83, g=.16); b.pops([42 + i * .085 for i in range(8)], 420, 45, .2); b.pops([46.35, 47.0, 47.85, 48.45], 560, 70, .3)
put(b.fx, rise(1.7), 49.2, .5); put(b.fx, whoosh(1.0, 250, 5000, .5), 50.6, .7); put(b.fx, boom(), 51.35, .95); put(b.fx, shimmer(2.4), 51.4, .9); b.pops([53.65], 520, 0, .3); b.tap(56.22); b.chime(56.3, 79, 83, 86, 91, g=.24)
b.mix(VO, 58.2, [0, 4, 9, 18, 26, 31, 35, 42, 51, 60]); captions(LINES, VO)
