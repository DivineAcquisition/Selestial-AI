"""Music, effects, mix and captions for the Recruiter ad.  python voice.py <models> && python score.py   (see ../band.py)"""
import os, sys; sys.path.append(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
from band import *; from voice import LINES
VO = {"a1": .15, "b1": 3.3, "b2": 5.3, "b3": 6.6, "c1": 9.2, "c2": 10.5, "d1": 14.3, "e1": 19.3, "f1": 26.3, "f2": 28.6, "g1": 32.3, "h1": 39.3, "i1": 46.15, "i2": 48.0, "j1": 50.7, "k1": 54.4, "k2": 56.85}
SONG = dict(zip(range(8, 58, 2), (G, D, Em, C, G, D, Em, Am, C, G, D, Em, Dsus, G, D, Em, C, Am, Dsus, Em, C, G, D, G, C)))
TUNE = ((10, 83), (11.5, 86), (14, 79), (17, 86), (17.6, 91), (19, 83), (20.7, 79), (21.5, 83), (22.3, 86), (24, 81), (26, 79), (28.3, 86), (29, 91), (30.5, 88), (32, 83), (34, 81), (36.5, 91), (37.5, 88), (39, 79), (41, 83), (43.6, 91), (44.6, 88), (50.5, 86), (51.25, 83), (52, 88), (53, 86), (54.9, 91), (56, 88), (57, 86))
b = Band(60, SONG, 8, 9, 58, soft=[(46, 50)], lift=[(9, 14), (50, 58)], rest=[13.5, 25.5, 38.5, 45.5, 50, 53.5], tune=TUNE, low=LOW)
put(b.fx, boom(), 0, .6); put(b.fx, shimmer(1.4), .05, .5); b.cut(3.1, g=.5); b.pile((3.35, 3.8, 4.35, 5.3, 5.75, 6.1, 6.6, 7.15), 7.1); b.cut(14, 19, 26, 32, 39, 46, 50.5, 54)
b.fly(13.6, 14.0, 19.0, 26.0, 28.9, 32.0, 34.4, 39.0, 43.55); b.tap(15.15, 15.5, 15.85, 16.2, 17.0, 28.3, 36.5); b.press(24.85, 33.35, 43.4); b.cheer(17.15)
[b.chime(t, n, g=.26, pan=.3) for t, n in ((20.7, 83), (21.5, 86), (22.3, 91))]; b.chime(22.9, 86, 91, 95); b.cheer(28.5); b.chime(34.15, 83, 88); b.cheer(36.65); b.pops([39.95 + .23 * i for i in range(10)], 420, 45); b.cheer(43.85)
b.pops([50.85 + .08 * i for i in range(8)], 460); put(b.fx, rise(1.2), 53.0, .3); put(b.fx, boom(), 54.85, .8); b.cheer(55.05); b.pops([56.65], 520, g=.3)
b.mix(VO, 59.3, (0, 3, 9, 14, 19, 26, 32, 39, 46, 50, 54, 60)); captions(LINES, VO)
