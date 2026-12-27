"""Music, effects and mix under the owner's own voice, and the captions.  python edit.py … && python score.py   (see ../band.py)"""
import json, os, sys; [sys.path.append(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", d)) for d in ("", "speaker")]
from band import *; from captions import write; import numpy as np
W = json.loads(open("words.js").read().split("= ", 1)[1].rstrip(";\n")); at = lambda w, n=0: [x[0] for x in W if x[2].lower().strip(".,") == w][n]
SONG = dict(zip([.25 + 2 * i for i in range(29)], (G, D, Em, C, G, D, Em, C, Am, C, G, D, Am, C, Em, D, G, D, Em, C, Am, D, G, D, Em, C, G, D, Dsus)))
b = Band(58, SONG, 1.25, 4.25, 55.25, soft=[(20.25, 26.25), (32.25, 40.25)], lift=[(40.25, 46.25), (48.25, 55.25)], rest=[19.75, 39.75, 47.75], tune=(), low=())
b.pops([2.75 + .1 * i for i in range(6)], 380, 60, g=.2); b.cut(4.2, 27.7, 46.55); b.pops([4.65, 5.0, 5.35], 440, 70, g=.2); b.fly(at("invest") - .1, 9.3, 9.5); b.pops([at("outreach") - .1 + .16 * i for i in range(8)], 520, 20, g=.12)
b.fly(14.3, 14.75, 19.3); b.pops([at("gathers"), at("intelligence"), at("buildings")], 480, 90, g=.26); b.chime(at("specific") - .1, 79, 84, g=.2)
b.pops([at("consistently") + .1 + .16 * i for i in range(3)], 420, 80, g=.22); b.pops([at("agents") - .1 + .08 * i for i in range(8)], 360, 45, g=.16); b.fly(at("prospector") - .3); b.chime(at("prospector") + .05, 83, 88, g=.22)
b.fly(32.25, 32.75, 36.9); b.pops([at("gathers", 1), at("intelligence", 1), at("buildings", 1)], 460, 70, g=.22); b.press(at("behalf") - .2); b.chime(at("behalf") - .1, 79, 86, g=.2)
b.fly(40.4); put(b.fx, boom(), at("24") - .05, .5); b.pops([at("24", 1) + .1 + .06 * i for i in range(10)], 400, 45, g=.11); put(b.fx, boom(), at("100") + .1, .6); b.cheer(at("100") + .12)
b.fly(47.95, 51.85); b.pops([48.72, 49.62, 50.52], 440, 80, g=.24); b.fly(52.05); b.cheer(52.95); b.pops([53.2, 53.4, 53.6], 480, 60, g=.18)
put(b.fx, whoosh(.7, 250, 4200, .85), 55.35, .5); put(b.fx, boom(), 55.85, .7); put(b.fx, shimmer(1.4), 55.95, .7)
b.mix({"take": 0}, 57.3, (0, 4, 9, 14, 20, 27, 32, 37, 40, 46, 48, 52, 55, 57))
write(W)
