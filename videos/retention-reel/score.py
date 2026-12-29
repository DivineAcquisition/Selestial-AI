"""Music, effects and mix under the owner's own voice, and the captions.  python edit.py … && python score.py   (see ../band.py)"""
import json, os, sys; [sys.path.append(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", d)) for d in ("", "speaker")]
from band import *; from captions import write; import numpy as np
W = json.loads(open("words.js").read().split("= ", 1)[1].rstrip(";\n")); at = lambda w, n=0: [x[0] for x in W if x[2].lower().strip(".,") == w][n]
SONG = dict(zip([.25 + 2 * i for i in range(29)], (C, G, Em, D, C, G, D, Em, C, G, Am, C, G, D, Em, C, C, G, Em, D, C, D, G, D, Em, C, G, D, Dsus)))
b = Band(57.2, SONG, .25, 2.25, 52.25, soft=[(4.25, 7.25), (22.25, 32.25)], lift=[(8.25, 10.25), (32.25, 42.25)], rest=[7.75, 32.75, 41.75], tune=(), low=())
b.fly(3.62); b.press(at("maurisa") - .1); b.cut(10.95, 41.96, 46.42); b.pops([at("best")], 480, g=.24)
b.fly(7.72); t = at("$70,000"); b.pops([t + .1 * i for i in range(10)], 380, 55, g=.13); put(b.fx, boom(), t + 1.05, .6); b.cheer(t + 1.15); b.pops([t + .2 + .13 * i for i in range(6)], 460, 40, g=.15)
b.fly(at("retention") - .3); b.chime(at("retention") + .05, 83, 88, g=.22); b.fly(15.36, 18.6); b.pops([at("people") - .05 + .3 * i for i in range(3)], 420, 70, g=.22); b.pops([at("worked", 1) + .28 * i for i in range(3)], 560, 60, g=.2)
b.fly(22.15); b.chime(at("hand", 1), 79, 86, g=.2); b.pops([at("works"), at("jobs") - .05], 460, 110, g=.26); b.fly(28.95); s = at("how"); b.pops([s + 1.9 * (i / 14) ** 1.0 for i in range(14)], 330, 18, g=.1)
b.fly(32.72); b.fly(*[at(w, n) - .1 for w, n in (("text", 0), ("emails", 0), ("specific", 1), ("reoccurring", 0))]); b.pops([at(w, n) for w, n in (("text", 0), ("emails", 0), ("specific", 1), ("reoccurring", 0))], 440, 60, g=.22); b.cheer(at("plan") + .05)
b.pops([at("built")], 520, g=.26); b.pops([at("tap"), at("link")], 480, 120, g=.26); b.chime(at("access"), 83, 88, g=.22)
put(b.fx, whoosh(.7, 250, 4200, .85), 52.8, .5); put(b.fx, boom(), 53.4, .7); put(b.fx, shimmer(1.4), 53.5, .7)
b.mix({"take": 0}, 56.4, (0, 4, 8, 11, 15, 22, 29, 33, 38, 42, 46, 50, 53, 56), room_on_voice=.012)
write(W)
