"""Music, effects, mix and captions for the service ad.  python voice.py <models> && python score.py   (see ../band.py)"""
import os, sys; sys.path.append(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
from band import *; from voice import LINES
VO = {"a1": .2, "a2": 2.6, "b1": 5.35, "b2": 9.55, "c1": 12.25, "c2": 13.85, "c3": 17.3, "d1": 21.2, "d2": 22.75, "d3": 27.5, "e1": 29.2, "f1": 35.2, "g1": 40.25, "g2": 41.9, "h1": 47.2, "h2": 49.85, "i1": 53.3, "i2": 55.5}
SONG = dict(zip(range(5, 57, 2), (G, D, Em, C, G, D, Em, C, Am, D, G, Em, C, D, G, D, Em, C, Am, Dsus, Em, C, G, D, C, Dsus)))
TUNE = ((5.5, 83), (6.25, 86), (7, 91), (12, 79), (14, 83), (15.9, 86), (19.2, 91), (20, 88), (21, 81), (23.75, 83), (25.5, 86), (27.6, 91), (29, 79), (31, 83), (33.1, 88), (35, 83), (36.5, 86), (38, 91), (47, 79), (48.5, 83), (50, 86), (51.25, 88), (53.3, 91), (57.85, 86))
b = Band(60, SONG, 5, 5.5, 57, soft=[(40, 47)], lift=[(5, 12), (17, 21), (53, 57)], rest=[11.5, 16.5, 20.5, 28.5, 34.5, 39.5, 46.5, 52.5], tune=TUNE, low=LOW[:3])
b.press(1.2); put(b.fx, whoosh(.9, 3200, 220, .8), 2.35, .5); b.pops([2.45 + .1 * i for i in range(6)], 300, -20, g=.14); b.cheer(3.3); put(b.fx, rise(1.2), 3.4, .3); put(b.fx, whoosh(.7, 250, 4200, .85), 4.5, .6); put(b.fx, boom(), 5.05, .8); put(b.fx, shimmer(1.6), 5.2, .8)
b.pops([5.25 + .05 * i for i in range(8)], 440, 40, g=.18); b.fly(9.0); b.pops([9.35 + .07 * i for i in range(8)], 520, 30, g=.2); b.cut(12, 17, 21, 29.2, 35, 39.8, 47, 53)
b.pops([12.55], 560, 60, g=.26); b.fly(13.1, 13.6, 14.05, 15.75); b.press(15.65); b.chime(16.05, 83, 88); b.pops([17.5, 18.35, 19.0], 560, 60, g=.22); b.tap(18.66, 19.18); b.cheer(19.35)
b.press(21.6); b.chime(22.15, 74, 71, g=.2); [b.chime(t, n, g=.22, pan=.2) for t, n in ((23.75, 79), (24.25, 83), (24.8, 86), (25.2, 91))]; b.fly(25.95); b.tap(27.3); b.cheer(27.5)
b.fly(29.35, 30.45, 31.45, 32.35); b.chime(30.37, 83, g=.18); b.chime(31.42, 86, g=.18); b.chime(31.8, 74, 71, g=.2); b.cheer(33.47)
b.pops([35.95 + .1 * i for i in range(4)], 380, 40, g=.2); b.pops([36.3, 36.5, 36.75, 37.0, 37.4, 37.75], 480, 50, g=.2); b.fly(38.0); b.cheer(38.45)
b.fly(41.95, 43.35, 44.4); b.press(42.9, 44.0); b.pops([44.8, 44.95, 45.1], 700, 20, g=.16); b.press(45.6); b.chime(45.75, 83, 88)
b.pops([47.35], 440, g=.2); b.fly(49.5, 49.95, 50.6, 51.25); put(b.fx, rise(1.3), 51.6, .32); put(b.fx, boom(), 53, .85); put(b.fx, shimmer(1.8), 53.1, .7); b.pops([53.8 + .08 * i for i in range(8)], 460); b.cheer(57.85)
b.mix(VO, 59.2, (0, 5, 9, 12, 17, 21, 29, 35, 40, 47, 53, 60)); captions(LINES, VO)
