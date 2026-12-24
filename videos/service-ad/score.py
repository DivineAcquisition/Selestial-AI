"""Music, effects, mix and captions for the service ad.  python voice.py <models> && python score.py   (see ../band.py)"""
import os, sys; sys.path.append(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
from band import *; from voice import LINES
VO = {"a1": .2, "a2": 2.6, "b1": 5.35, "b2": 9.55, "c1": 12.25, "c2": 13.85, "c3": 17.3, "d1": 21.2, "d2": 22.75, "d3": 27.5, "e1": 29.2, "f1": 35.2, "g1": 40.25, "g2": 41.9, "h1": 47.2, "h2": 49.85, "i1": 53.3, "i2": 55.5}
SONG = dict(zip(range(5, 57, 2), (G, D, Em, C, G, D, Em, C, Am, D, G, Em, C, D, G, D, Em, C, Am, Dsus, Em, C, G, D, C, Dsus)))
TUNE = ((5.5, 83), (6.25, 86), (7, 91), (12, 79), (14, 83), (15.9, 86), (19.2, 91), (20, 88), (21, 81), (23.75, 83), (25.5, 86), (27.6, 91), (29, 79), (31, 83), (33.1, 88), (35, 83), (36.5, 86), (38, 91), (47, 79), (48.5, 83), (50, 86), (51.25, 88), (53.3, 91), (57.85, 86))
b = Band(60, SONG, 5, 5.5, 57, soft=[(40, 47)], lift=[(5, 12), (17, 21), (53, 57)], rest=[11.5, 16.5, 20.5, 28.5, 34.5, 39.5, 46.5, 52.5], tune=TUNE, low=LOW[:3])
b.pops([.3, .58, .86], 420, 40, g=.16); b.cut(2.5, g=.45); b.pops([3.15 + .19 * i for i in range(6)], 520, 55, g=.26); put(b.fx, rise(1.3), 3.75, .32); put(b.fx, whoosh(.7, 250, 4200, .85), 4.4, .6); put(b.fx, boom(), 5.3, .8); put(b.fx, shimmer(1.6), 5.45, .8)
b.pops([6.85 + .09 * i for i in range(8)], 440, 40); b.cut(9.1, 12, 17, 21, 29, 35, 40, 47, 53); b.fly(9.5, 13.75, 21.9, 23.5, 23.75, 27.1, 32.3, 35.35, 37.3, 40.3, 47.1, 49.7, 50.95)
b.pops([12.75, 13.6], 560, 60, g=.24); b.press(15.8); b.chime(15.95, 83, 88); b.tap(18.66, 19.18); b.cheer(19.45)
b.chime(22.5, 74, 71, g=.2); [b.chime(t, n, g=.2, pan=.25) for t, n in ((23.9, 79), (24.5, 83), (25.2, 86), (25.8, 88), (26.3, 91))]; b.cheer(27.85)
b.chime(30.7, 74, 71, g=.2); b.cheer(33.12); b.cheer(37.95); b.press(42.2, 45.1); b.chime(45.3, 83, 88)
b.pops([47.95 + .3 * i for i in range(4)], 560, 60, g=.24); put(b.fx, rise(1.3), 51.7, .32); put(b.fx, boom(), 53, .85); put(b.fx, shimmer(1.8), 53.1, .7); b.pops([54.0 + .07 * i for i in range(8)], 460); b.cheer(57.85)
b.mix(VO, 59.2, (0, 5, 9, 12, 17, 21, 29, 35, 40, 47, 53, 60)); captions(LINES, VO)
