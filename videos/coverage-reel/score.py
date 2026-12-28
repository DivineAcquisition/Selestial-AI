"""Music, effects and mix under the owner's own voice, and the captions.  python edit.py … && python score.py   (see ../band.py)"""
import json, os, sys; [sys.path.append(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", d)) for d in ("", "speaker")]
from band import *; from captions import write; import numpy as np
W = json.loads(open("words.js").read().split("= ", 1)[1].rstrip(";\n")); at = lambda w, n=0: [x[0] for x in W if x[2].lower().strip(".,") == w][n]
SONG = dict(zip([.25 + 2 * i for i in range(44)], (Em, G, D, C, Em, G, D, C, Am, C, Em, D, Am, C, G, D, Em, C, G, D, Em, G, D, C, Em, G, D, C, Am, C, G, D, Am, C, G, D, Em, C, G, D, Em, C, G, Dsus)))
b = Band(86.4, SONG, 1.25, 4.25, 82.25, soft=[(14.25, 26.25), (50.25, 68.25)], lift=[(28.25, 38.25), (76.25, 82.25)], rest=[9.75, 38.25, 76.25], tune=(), low=())
b.pops([at("surprised") - .05, at("stuff") - .05, at("done") - .05], 460, 90, g=.26); b.cut(4.86, 9.9, 38.4); b.fly(at("era") - .15, 8.75); b.chime(at("right") - .05, 83, 88, g=.2)
b.press(at("malik") - .1); b.pops([at("two") - .05], 480, g=.24); b.fly(14.35); b.pops([15.1 + .13 * i for i in range(8)], 380, 30, g=.13); b.pops([at("same") + .1 * i for i in range(8)], 300, -6, g=.09); b.pops([at("scattered") - .1, at("can't") - .1, at("marketing") - .1], 330, -20, g=.24)
b.fly(27.2); b.pops([at("lot") - .5 + .14 * i for i in range(6)], 440, 45, g=.18); b.pops([at("except")], 520, g=.24); b.chime(at("that's") + .02, 79, 84, g=.2)
b.fly(39.2, 41.2, 43.9, 46.7, 49.4, 53.5, 56.4); b.chime(39.75, 79, 86, g=.2); b.cheer(at("24/7") + .1); b.press(at("recruiter")); b.pops([at("creating") - .1, at("apply") - .1, at("guiding") - .1, at("agreements") - .1], 420, 70, g=.26); b.fly(64.5, 69.15); b.chime(at("care"), 83, 88, g=.22)
b.pops([at("communicates") - .1, at("dispatch", 2) - .05], 480, 110, g=.26); b.fly(72.65, 76.35); put(b.fx, boom(), at("coverage", 1) - .05, .6); b.cheer(at("24/7", 1) + .05); b.pops([at("coverage", 1) + .15, at("coverage", 1) + .29], 520, 80, g=.2)
put(b.fx, whoosh(.7, 250, 4200, .85), 82.2, .5); put(b.fx, boom(), 82.7, .7); put(b.fx, shimmer(1.4), 82.8, .7)
b.mix({"take": 0}, 85.6, (0, 5, 10, 14, 21, 27, 33, 39, 47, 57, 65, 69, 77, 82, 85), room_on_voice=.012)
write(W)
