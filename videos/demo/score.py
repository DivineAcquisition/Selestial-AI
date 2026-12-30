"""Music, effects and mix under the owner's own voice.  python place.py … && python score.py && python captions.py   (see ../band.py)"""
import json, os, sys; [sys.path.append(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", d)) for d in ("", "speaker")]
from band import *; import numpy as np
V = json.loads(open("vo.js").read().split("= ", 1)[1].rstrip(";\n")); KEYS = ["hook", "lev", "meet", "morning", "sales", "dispatch", "quality", "care", "retention", "marketing", "prospector", "recruiter", "office", "control", "payoff", "cta"]
at = lambda k, w, n=0: [x[0] for x in V[k]["w"] if x[2].lower().strip(".,?") == w][n]
A, B_, S_, L_ = [C, G, Em, D], [C, G, D, Em], [Em, C, G, D], [Am, C, G, Dsus]   # home, moving, quiet, before a turn
PART = [(0.25, S_), (16.25, A), (32.25, B_), (48.25, S_), (64.25, A), (72.25, S_), (80.25, B_), (96.25, A), (112.25, B_), (128.25, A), (144.25, B_), (160.25, A), (176.25, L_), (184.25, B_), (192.25, S_), (206.25, A)]
SONG = {}; t = .25
while t < 215: p = [x for x in PART if x[0] <= t][-1]; SONG[round(t, 2)] = p[1][int(round((t - p[0]) / 2)) % 4]; t += 2
b = Band(224, SONG, .25, 18.75, 215.75, soft=[(50.25, 64.25), (72.25, 79.25), (99.25, 104.25), (112.0, 113.9), (178.75, 183.25), (193.25, 206.75)], lift=[(18.75, 34.25), (38.25, 48.25), (84.25, 88.25), (123.75, 134.25), (145.75, 152.25), (163.75, 172.25), (206.75, 215.75)], rest=[18.25, 50.25, 79.0, 163.25, 206.5], tune=(), low=())
fx = lambda s, t, g=.5, pan=0: put(b.fx, s, t, g, pan)
# act 1
b.pops([2.55, 2.62, 2.7, 2.8, 2.7], 420, 45, g=.14); [(b.fly(at("hook", w) - .2, g=.3), b.pops([at("hook", w) - .02], 360, g=.26)) for w in ("receptionist", "dispatcher", "recruiter", "person")]; fx(boom(), 11.15, .6); fx(whoosh(.6, 300, 5000, .8), 13.0, .5)
def lever(hit): fx(whoosh(.5, 900, 5000, .8), hit - .45, .5); fx(boom(), hit, .9); fx(click(), hit, .5); b.pops([hit + .4 + .03 * i for i in range(8)], 500, 60, g=.12)
lever(17.12); fx(boom(), 18.72, .8); fx(shimmer(1.8), 18.72, .8); b.cheer(18.8); b.fly(22.1); b.pops([26.25 + .13 * i for i in range(8)], 420, 40, g=.17); b.fly(29.1, 30.2, 31.2); b.cut(33.2); b.fly(36.5, 40.6, 42.75, 44.35, 46.25); [b.chime(t, n, n + 5, g=.24) for t, n in ((41.35, 79), (43.3, 81), (44.9, 83))]; b.press(47.0); b.chime(47.0, 86, 91, g=.24)
# every agent's line
for t0, t1 in ((49, 50.95), (68.95, 70.85), (89.2, 91.05), (99.55, 100.85), (110.1, 111.95), (122.2, 123.75), (134.65, 136.2), (152.5, 154.15)): fx(rise(t1 - t0 - .2), t0, .2); b.chime(t0 + .3, 74, 79, g=.2); fx(whoosh(.7, 400, 4200, .5), t1 - .2, .42)
# act 2
b.pops([52.8, at("sales", "sales"), 57.05], 520, 70, g=.3); b.pops([58.15, 58.45, 58.75], 430, 40, g=.18); [fx(click(), 58.5 + .085 * i, .10) for i in range(14)]; b.fly(60.1, 64.7, g=.3); b.chime(60.95, 83, 88, g=.24); b.pops([at("sales", "follows")], 560, g=.3); b.cheer(64.1)
fx(boom(), 72.85, .7); b.pops([74.15], 300, g=.36); fx(boom(), 76.85, .4); b.cut(79.2); b.pops([80.45, 81.1, 81.7], 430, 60, g=.24); b.fly(82.2, g=.32); b.press(84.2); b.cheer(84.4); b.pops([86.95], 600, g=.22); b.fly(91.0, 95.85); b.pops([93.4, 94.0, 94.35, 94.6], 470, 45, g=.22); b.fly(100.7, 102.2, 103.5); b.pops([103.85, 104.65, 105.4], 480, 70, g=.24); b.chime(at("care", "resolved"), 79, 86, g=.24)
# act 3
b.fly(113.9, 116.9, 123.85, 125.9, 128.55, 130.05, 131.7, 137.95, 140.0, 141.7, 143.3, 149.0, 154.15, 157.5); b.pops([119.0, 119.95], 540, 90, g=.26); b.pops([127.0, 127.2, 127.4], 520, 80, g=.28); b.chime(133.35, 83, 88, 91, g=.26); b.pops([146.1, 147.45], 480, 90, g=.28); b.cheer(at("prospector", "walkthrough")); b.pops([159.0 + .4 * i for i in range(4)], 470, 60, g=.24); b.chime(160.4, 86, 91, g=.22)
# act 4
fx(whoosh(1.4, 200, 3000, .5), 161.8, .6); b.pops([at("office", w) - .05 for w in ("booking", "quotes", "invoices", "clients", "crew", "inbox")], 440, 55, g=.3); b.fly(171.9, 173.8, 175.1); [fx(click(), 176.25 + .072 * i, .09 + .03 * (i % 3)) for i in range(26)]; fx(boom(), 179.4, .6); b.fly(181.3, 187.35, 189.45); b.press(184.1, 185.65); b.chime(184.5, 79, 84, g=.22); b.chime(186.1, 81, 86, g=.22); fx(rise(1.0), 188.1, .22); b.chime(189.1, 83, 88, 91, g=.24); b.chime(at("control", "record"), 79, 86, g=.2)
fx(whoosh(.9, 250, 3000, .5), 193.3, .5); lever(195.12); b.pops([199.75 + .52 * i for i in range(8)], 480, 38, g=.24); b.fly(199.0, 202.0, 203.35, 204.85); fx(boom(), 207.1, .7); fx(shimmer(2.0), 207.1, .8); b.pops([207.5 + .1 * i for i in range(7)], 400, 40, g=.15); b.cut(210.6); b.chime(at("cta", "seven"), 83, 88, g=.26); b.press(213.0); b.pops([215.65 + .07 * i for i in range(8)], 440, 40, g=.16); fx(boom(), 215.85, .8); fx(shimmer(2.2), 215.85, .9)
b.mix({f"{i + 1:02d}{k}": V[k]["t"] for i, k in enumerate(KEYS)}, 221, (0, 13, 22, 37, 50, 70, 90, 110, 134, 161, 178, 193, 209, 224), room_on_voice=.012)
