"""The sound of "You looked. You didn't start.": it closes the tab, then every question lands low and every answer lifts."""
import sys; sys.path.insert(0, "../.."); sys.path.insert(0, "..")
from band import *; from lines import LINES
VO = dict(a1=.35, a2=2.15, a3=4.1, b1=6.45, b2=9.4, b3=11.05, c1=15.55, c2=17.3, d1=21.4, d2=23.15, e1=27.25, e2=29.2, f1=34.3, f2=36.0, f3=37.5, g1=41.6, g2=43.5, g3=45.4, g4=50.5)
prog = [Em, C, Em, C, G, D, Em, C, G, D, Em, C, G, D, Em, C, G, D, Am, C, G, D, Em, C, Dsus]
b = Band(55.5, {2 * i: c for i, c in enumerate(prog)}, 0, 6, 50, soft=((14, 16), (20, 22), (26, 28), (34, 36)), lift=((36, 42), (44, 50)), rest=(5.5, 15.5, 21.5, 27.5, 35.5, 49.5),
  tune=[(9.5, 79), (10, 83), (18.5, 79), (19, 83), (19.5, 86), (30.5, 83), (31, 86), (36, 79), (36.5, 83), (37, 86), (37.5, 91), (44, 83), (44.5, 86), (45, 91), (48, 86), (48.5, 91)])
put(b.fx, boom(), 0, .45); b.fly(.15, 2.05); put(b.fx, popfx(520, 1.3, .08), 1.0, .3); b.press(2.78); put(b.fx, whoosh(.5, 4200, 200, .3), 2.88, .8); put(b.fx, popfx(150, .5, .18), 3.14, .9); put(b.fx, boom(), 4.12, .7)
for t in (6.1, 15.3, 21.1, 27.0, 34.0): put(b.fx, whoosh(.6, 300, 3600, .6), t - .1, .5); put(b.fx, popfx(190, .7, .15), t + .24, .8); put(b.fx, boom(), t + .2, .3)  # a question lands
for t in (9.0, 17.0, 22.85, 28.9, 41.3): put(b.fx, whoosh(.9, 260, 5200, .45), t, .55)  # the page opens on an answer
for t, n in ((14.5, (79, 83)), (20.45, (79, 83, 86)), (26.3, (81, 86)), (33.2, (79, 83, 86)), (40.6, (83, 86, 91))): b.chime(t, *n, g=.24)  # answered
b.tap(10.0, 11.75); [put(b.fx, click(), 12.85 + i * .075, .13) for i in range(12)]; b.press(14.28); b.chime(14.36, 83, 88, g=.2)
for i in range(6): put(b.fx, popfx(420 + 60 * i, 1.5, .1), 19.15 + i * .16, .42, -.4 + .16 * i); b.chime(19.17 + i * .16, [74, 76, 79, 83, 86, 91][i], g=.14)
put(b.fx, rise(.85), 23.72, .6); put(b.fx, popfx(110, .5, .26), 24.55, 1.3); put(b.fx, boom(), 24.55, .7); b.pops([24.95], 420, 0, .4)
b.pops([29.2, 29.3, 29.4, 29.5], 460, 60, .28); b.press(30.73); b.chime(30.8, 79, 83, g=.22); b.pops([31.75, 31.88, 32.01, 32.14], 520, 60, .3); [b.chime(32.55 + i * .13, [79, 83, 86, 91][i], g=.16, pan=-.3 + .2 * i) for i in range(4)]
put(b.fx, popfx(200, .8, .14), 36.0, .8); b.chime(36.1, 79, 83, g=.22); b.fly(37.3); b.pops([37.62 + i * .125 for i in range(7)], 420, 60, .4); put(b.fx, boom(), 38.55, .7); b.cheer(38.57)
b.pops([42.15 + i * .1 for i in range(5)], 460, 55, .24); b.pops([43.85 + i * .13 for i in range(7)], 420, 45, .3); b.press(46.93); b.chime(47.0, 86, 83, g=.22); b.chime(48.12, 79, 83, 86, g=.26)
put(b.fx, rise(1.5), 47.9, .45); put(b.fx, whoosh(1.0, 250, 5000, .5), 49.05, .7); put(b.fx, boom(), 49.8, .95); put(b.fx, shimmer(2.4), 49.85, .9); b.pops([52.05], 520, 0, .3); b.tap(53.32); b.chime(53.4, 79, 83, 86, 91, g=.24)
b.mix(VO, 53.8, [0, 6, 9, 15, 21, 27, 34, 41, 49, 55]); captions(LINES, VO)
