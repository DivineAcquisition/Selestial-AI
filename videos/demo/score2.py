"""Music, effects and mix of the second cut (cut2.js).  python place.py … 2 && python score2.py && python captions.py 2   Effects that stay with an old scene are given in the first cut's seconds, through m()."""
import json, os, re, sys; [sys.path.append(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", d)) for d in ("", "speaker")]
import band, sound; from band import *; import numpy as np
band.voice = lambda v: sound.voice(v, "audio/voice2"); band.master = lambda x: sound.master(x, "audio/mix2.wav")
V = json.loads(open("vo2.js").read().split("= ", 1)[1].rstrip(";\n")); P = np.array([[float(a), float(b)] for a, b in re.findall(r"\[(-?[\d.]+), (-?[\d.]+)\]", re.search(r"const P = \[(.*?)\];", open("cut2.js").read(), re.S)[1])])
m = lambda *t: [float(np.interp(x, P[:, 0], P[:, 1])) for x in t]; at = lambda k, w, n=0: [x[0] for x in V[k]["w"] if x[2].lower().strip(".,?!") == w][n]
A, B_, S_, L_ = [C, G, Em, D], [C, G, D, Em], [Em, C, G, D], [Am, C, G, Dsus]   # home, moving, quiet, before a turn
PART = [(0.25, S_), (16.25, L_), (22.25, A), (26.25, S_), (34.25, B_), (48.25, A), (58.25, S_), (68.25, A), (84.25, B_), (90.25, S_), (98.25, B_), (114.25, A), (126.25, B_), (142.25, A), (154.25, B_), (170.25, A), (178.25, B_), (192.25, L_), (198.25, B_), (210.25, S_), (222.25, A), (226.25, L_), (232.25, B_), (248.25, A), (264.25, L_), (266.25, S_), (276.25, A), (280.25, B_)]
SONG = {}; t = .25
while t < 285: p = [x for x in PART if x[0] <= t][-1]; SONG[round(t, 2)] = p[1][int(round((t - p[0]) / 2)) % 4]; t += 2
b = Band(291, SONG, .25, 23.75, 285.25, soft=[(26.25, 34.25), (42.25, 47.25), (57.25, 68.75), (90.25, 97.75), (116.25, 121.25), (128.25, 130.75), (191.75, 198.25), (210.75, 222.25), (225.25, 230.25), (249.75, 253.25), (265.25, 276.25)], lift=[(23.75, 26.25), (34.25, 42.25), (49.75, 56.75), (102.75, 106.75), (142.25, 154.25), (163.25, 170.25), (179.25, 191.25), (222.25, 225.25), (234.25, 249.25), (256.75, 264.75), (276.25, 285.25)], rest=[23.25, 33.75, 68.25, 97.25, 178.25, 222.0, 233.75, 252.75, 275.75], tune=(), low=())
fx = lambda s, t, g=.5, pan=0: put(b.fx, s, t, g, pan)
def lever(hit): fx(whoosh(.5, 900, 5000, .8), hit - .45, .5); fx(boom(), hit, .9); fx(click(), hit, .5); b.pops([hit + .4 + .03 * i for i in range(8)], 500, 60, g=.12)
# act 1
b.pops(m(2.55, 2.62, 2.7, 2.8, 2.7), 420, 45, g=.14); [(b.fly(t - .15, g=.3), b.pops([t + .05], 360, g=.26)) for t in m(6.08, 7.28, 8.28, 9.68)]; fx(boom(), 14.6, .6); fx(whoosh(.6, 300, 5000, .8), 17.15, .5); fx(boom(), 18.1, .4)
lever(22.45); fx(boom(), 23.82, .8); fx(shimmer(1.8), 23.82, .8); b.cheer(23.9); b.fly(25.2)
b.fly(28.25, g=.32); b.pops([28.4], 400, g=.3); b.pops([31.0], 230, g=.34); fx(boom(), 32.1, .55); b.fly(33.0); b.pops([m(26.25)[0] + .13 * i for i in range(8)], 420, 40, g=.17); b.fly(39.05, 40.1, 41.0, 42.2); b.cut(43.6); fx(boom(), 46.1, .5); b.chime(46.15, 74, 81, 86, g=.24); b.fly(*m(36.55, 40.6, 42.75, 44.35, 46.25)); [b.chime(t, n, n + 5, g=.24) for t, n in zip(m(41.35, 43.3, 44.9), (79, 81, 83))]; b.press(*m(47.0)); b.chime(m(47)[0], 86, 91, g=.24)
b.pops([58.2], 520, g=.32); fx(boom(), 59.0, .5); fx(boom(), 61.5, .5); [fx(click(), t, .22) for t in (61.65, 61.79, 61.92, 62.07, 62.44, 63.02, 63.13, 63.5, 63.87, 64.04, 64.24)]; fx(whoosh(.8, 3000, 300, .6), 66.5, .5); fx(boom(), 67.0, .6)
# every agent's line
for p, q in ((49, 50.95), (68.95, 70.85), (89.2, 91.05), (99.55, 100.85), (110.1, 111.95), (122.2, 123.75), (134.65, 136.2), (152.5, 154.15)): t0, t1 = m(p, q); fx(rise(max(.7, t1 - t0 - .2)), t0, .2); b.chime(t0 + .25, 74, 79, g=.2); fx(whoosh(.7, 400, 4200, .5), t1 - .2, .42)
# act 2
b.pops([69.2, 72.15, 74.3], 520, 70, g=.3); b.pops(m(58.15, 58.45, 58.75), 430, 40, g=.18); [fx(click(), m(58.4)[0] + .1 + .085 * i, .10) for i in range(14)]; b.fly(76.65, g=.3); b.chime(m(60.95)[0], 83, 88, g=.24); b.pops([80.85], 560, g=.32); b.pops([84.65], 660, g=.3); b.cheer(85.0)
fx(boom(), 90.93, .7); b.pops([92.7], 300, g=.36); fx(boom(), 96.25, .4); fx(boom(), 97.7, .7); b.cut(97.6); b.pops(m(80.45, 81.1, 81.7), 430, 60, g=.24); b.fly(m(82.3)[0], g=.32); b.press(102.95); b.cheer(103.15); b.pops([105.35], 600, g=.22); b.fly(*m(91.0, 95.9)); b.pops(m(93.4, 94.0, 94.35, 94.6), 470, 45, g=.22); b.fly(*m(100.8, 102.2, 103.5)); b.pops(m(103.85, 104.65, 105.4), 480, 70, g=.24); b.chime(at("care", "fixed"), 79, 86, g=.24)
# act 3
b.fly(*m(113.95, 116.95, 123.9, 125.9, 128.55, 130.1, 131.75, 138.0, 140.0, 141.7, 143.3, 149.05, 154.2, 157.55)); b.pops([137.5, 139.35], 540, 90, g=.26); b.chime(141.4, 83, 88, g=.26); b.pops(m(127.0, 127.2, 127.4), 520, 80, g=.28); fx(boom(), 153.35, .5); b.chime(153.4, 83, 88, 91, g=.28); b.pops(m(146.1, 147.45), 480, 90, g=.28); b.cheer(at("prospector", "walkthrough")); b.pops(m(159.0, 159.4, 159.8, 160.2), 470, 60, g=.24)
# act 4
fx(whoosh(1.4, 200, 3000, .5), 178.4, .6); b.pops([at("office", w) - .05 for w in ("booking", "quotes", "invoices", "clients", "crew", "inbox")], 440, 55, g=.3); b.fly(*m(171.95, 173.85, 175.15)); [fx(click(), m(176.2)[0] + .066 * i, .09 + .03 * (i % 3)) for i in range(26)]
fx(whoosh(.9, 250, 3000, .5), 191.6, .4); fx(boom(), 194.2, .6); b.chime(196.0, 74, 79, g=.2); fx(boom(), 197.1, .6); b.fly(*m(181.35, 187.4, 189.5)); b.press(*m(184.1, 185.65)); b.chime(m(184.5)[0], 79, 84, g=.22); b.chime(m(186.1)[0], 81, 86, g=.22); fx(rise(1.0), 207.05, .22); b.chime(208.1, 83, 88, 91, g=.24); b.chime(at("control", "record"), 79, 86, g=.2)
fx(whoosh(.9, 250, 3000, .5), 210.8, .5); lever(m(195.12)[0]); b.pops(m(*[199.75 + .52 * i for i in range(8)]), 480, 38, g=.24); b.fly(*m(199.0, 202.0, 203.35, 204.85)); fx(boom(), 222.5, .7); fx(shimmer(2.0), 222.5, .8); b.pops(m(*[207.5 + .1 * i for i in range(7)]), 400, 40, g=.15)
b.cut(225.1); fx(boom(), 225.55, .5); b.fly(228.3); fx(boom(), 231.1, .6); b.chime(231.15, 83, 88, g=.26)
# the plans, the math, the evening, the choice
b.fly(232.7, 234.5, 240.6); [fx(click(), t + .055 * i, .12) for t in (235.95, 242.75) for i in range(12)]; b.chime(236.75, 79, 86, g=.24); b.chime(243.5, 83, 88, 91, g=.26); b.pops([238.8, 239.2, 239.9], 440, 60, g=.28); b.pops([243.85, 243.95, 244.05, 245.35, 245.95, 246.65, 247.3, 248.05], 420, 45, g=.26); b.cut(249.7)
fx(boom(), 250.75, .5); b.fly(252.0, g=.32); [fx(click(), 253.35 + .06 * i, .12) for i in range(16)]; b.chime(254.5, 83, 88, 91, g=.28); b.pops([256.82, 257.6], 420, 120, g=.34); b.fly(259.0); b.pops([259.95], 700, g=.3); b.cheer(263.75)
fx(whoosh(1.2, 2600, 250, .5), 265.1, .5); fx(shimmer(2.2), 268.1, .4); b.fly(269.1, 272.0, g=.2); b.pops([270.25], 480, g=.22); b.chime(270.9, 79, 83, g=.18); b.pops([273.4, 274.8], 440, 60, g=.2); fx(rise(1.0), 275.3, .2); fx(shimmer(2.4), 276.4, .7); fx(boom(), 277.0, .4)
b.cut(279.0); b.fly(279.45, 280.8); b.chime(279.7, 83, 88, g=.24); b.chime(281.05, 86, 91, g=.24); b.pops(m(*[215.65 + .07 * i for i in range(8)]), 440, 40, g=.16); fx(boom(), 285.12, .8); fx(shimmer(2.2), 285.12, .9)
b.mix({f"{i + 1:02d}{k}": V[k]["t"] for i, k in enumerate(V)}, 288.2, (0, 18, 26, 34, 57, 69, 88, 108, 128, 155, 179, 192, 211, 225, 233, 250, 265, 279, 291), room_on_voice=.012)
