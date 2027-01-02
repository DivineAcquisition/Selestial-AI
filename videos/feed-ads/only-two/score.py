"""The sound of "Only two need you": a run of notes that climbs as the cards land, then one chime lower for each card done."""
import sys; sys.path.insert(0, "../.."); sys.path.insert(0, "..")
from band import *; from lines import LINES
VO = dict(a1=.3, a2=2.45, b1=4.95, b2=6.6, c1=8.9, d1=11.3, e1=13.85, f1=16.25, g1=18.3, h1=21.5, h2=23.4, i1=24.95, i2=26.95, i3=28.3, j1=32.7, j2=35.35)
HITS = [5.4, 6.95, 8.0, 9.45, 10.45, 11.85, 12.65, 13.35, 14.5, 15.45, 17.15, 19.45]; TAP = [29.55, 30.45]
prog = [Em, C, G, D, Em, C, G, D, Am, C, G, D, Em, C, G, D]
b = Band(40.5, {2 * i: c for i, c in enumerate(prog)}, 0, 4, 32, soft=((21, 24), (24, 28)), lift=((16, 21), (28, 32)), rest=(3.5, 23.5, 31.5),
  tune=[(28, 79), (28.5, 83), (29, 86), (30.5, 91), (31, 86)])
LAND = [-.95 + n * .172 + .34 for n in range(14)]
for n, t in enumerate(x for x in LAND if x > 0): put(b.fx, popfx(300 + 34 * n, 1.4, .1), t, .5, (-1) ** n * .5); put(b.fx, pluck(64 + [0, 3, 7, 10, 12, 15, 19, 22, 24, 27, 31, 34][n % 12] // 2, .5), t, .16, (-1) ** n * .4)
put(b.fx, boom(), 0, .5); b.fly(2.65, 2.9); b.chime(2.95, 71, 76, g=.18); b.chime(3.2, 74, 79, g=.18); put(b.fx, rise(1.3), 3.0, .4); put(b.fx, whoosh(1.2, 240, 5600, .6), 4.1, .7)
SCALE = [91, 88, 86, 83, 86, 83, 81, 79, 81, 79, 83, 86]
for n, t in enumerate(HITS):
    put(b.fx, whoosh(.6, 500, 4200, .75), t - .5, .26, (-1) ** n * .3); put(b.fx, popfx(240, .8, .13), t, .6); b.chime(t + .03, SCALE[n] - 12, SCALE[n], g=.26, pan=(-1) ** n * .25)
put(b.fx, whoosh(1.2, 5200, 260, .3), 20.9, .6); b.cheer(21.75); put(b.fx, whoosh(1.0, 3000, 160, .5), 22.9, .7); put(b.fx, boom(), 23.5, .55)
for t in (24.55, 26.5): put(b.fx, whoosh(.8, 300, 5000, .5), t, .55); b.chime(t + .5, 74, 81, g=.2)
for t, n in zip(TAP, ((79, 83), (83, 86, 91))): b.press(t); put(b.fx, popfx(420, 1.5, .1), t, .5); b.chime(t + .08, *n, g=.3)
b.cheer(30.6); put(b.fx, rise(1.3), 30.9, .5); put(b.fx, whoosh(1.0, 250, 5000, .5), 31.9, .7); put(b.fx, boom(), 32.55, .95); put(b.fx, shimmer(2.4), 32.6, .9); b.pops([34.85], 520, 0, .3); b.tap(37.92); b.chime(38.0, 79, 83, 86, 91, g=.24)
b.mix(VO, 38.7, [0, 4, 9, 14, 21, 25, 29, 32, 40]); captions(LINES, VO)
