"""Music, effects and mix under the owner's own voice, and the captions.  python edit.py … && python score.py   (see ../band.py)"""
import json, os, sys; [sys.path.append(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", d)) for d in ("", "speaker")]
from band import *; from captions import write; import numpy as np
W = json.loads(open("words.js").read().split("= ", 1)[1].rstrip(";\n")); at = lambda w, n=0: [x[0] for x in W if x[2].lower().strip(".,") == w][n]
SONG = dict(zip([.25 + 2 * i for i in range(29)], (G, Em, C, D, G, Em, C, D, Am, C, Em, C, G, D, Em, C, G, D, Am, D, Em, C, G, D, Am, C, G, D, Dsus)))
b = Band(57.4, SONG, .25, 2.25, 53.25, soft=[(6.25, 9.25), (13.25, 18.25), (46.25, 52.25)], lift=[(18.25, 38.25)], rest=[5.75, 17.75, 45.75], tune=(), low=())
b.pops([at("ai") - .08 + .06 * i for i in range(8)], 380, 45, g=.15); b.fly(5.9); b.pops([at("actually") + .15 * i for i in range(6)], 280, -8, g=.22); b.fly(at("ai", 1) - .2); b.pops([at("ai", 1) - .1 + .08 * i for i in range(6)], 460, 40, g=.15); b.chime(at("substantial"), 83, 88, g=.2)
b.fly(13.4, 18.2); b.pops([at("agents", 2), at("execute"), at("day-to-day"), at("tasks")], 440, 70, g=.24)
b.fly(*[at(w, n) - .15 for w, n in (("like", 0), ("sending", 0), ("doing", 0), ("making", 0), ("doing", 1), ("even", 0), ("hiring", 0), ("making", 1))]); b.pops([at(w, n) + .05 for w, n in (("like", 0), ("sending", 0), ("doing", 0), ("making", 0), ("doing", 1), ("even", 0), ("hiring", 0), ("making", 1))], 420, 45, g=.22); b.cheer(at("24/7") + .1)
b.cut(37.62, 41.36); b.fly(at("agents", 3) - .2); b.press(at("majority")); b.pops([at("missing")], 360, g=.22); b.chime(at("right"), 83, 88, g=.2)
b.fly(45.75); b.pops([at("platforms") + .1 + .55 * i for i in range(4)], 400, 50, g=.2); b.pops([at("specific") + .22 * i for i in range(4)], 520, 80, g=.24); b.chime(at("need"), 83, 90, g=.22)
put(b.fx, whoosh(.7, 250, 4200, .85), 53.1, .5); put(b.fx, boom(), 53.7, .7); put(b.fx, shimmer(1.4), 53.8, .7)
b.mix({"take": 0}, 56.6, (0, 3, 6, 10, 14, 19, 25, 31, 38, 42, 46, 50, 53, 56), room_on_voice=.012)
write(W)
