"""Music, effects and mix under the owner's own voice, and the captions.  python edit.py … && python score.py   (see ../band.py)"""
import json, os, sys; [sys.path.append(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", d)) for d in ("", "speaker")]
from band import *; from captions import write; import numpy as np
# Times are the first cut's, as in film.js: R gives each its place in the cut in use (retime.js).
MAP = np.array(json.loads(open("retime.js").read().split("REEL.retime = ", 1)[1].rstrip(";\n"))); R = lambda t: float(np.interp(t, MAP[:, 0], MAP[:, 1]))
class Re(Band):
    def fly(s, *t): super().fly(*map(R, t))
    def cut(s, *t): super().cut(*map(R, t))
    def press(s, *t): super().press(*map(R, t))
    def cheer(s, t): s.raw = 1; super().cheer(R(t)); s.raw = 0
    def pops(s, t, *a, **k): super().pops([R(x) for x in t], *a, **k)
    def chime(s, t, *a, **k): super().chime(t if getattr(s, 'raw', 0) else R(t), *a, **k)
W = json.loads(open("words.js").read().split("= ", 1)[1].rstrip(";\n")); at = lambda w, n=0: [x[0] for x in W if x[2].lower().strip(".,") == w][n]
SONG = dict(zip([.25 + 2 * i for i in range(34)], (G, D, Em, C, G, D, Em, C, Am, C, G, D, Am, C, Em, D, G, D, Em, C, Am, C, G, D, G, D, Em, C, Am, D, G, D, Em, C, Dsus)))
b = Re(66.9, SONG, 1.25, 4.25, 64.25, soft=[(20.25, 26.25), (32.25, 42.25), (48.25, 55.25)], lift=[(42.25, 48.25), (57.25, 64.25)], rest=[19.75, 41.75, 56.75], tune=(), low=())
b.pops([2.75 + .1 * i for i in range(6)], 380, 60, g=.2); b.cut(4.2, 27.7, 50.79, 57.55); b.pops([4.65, 5.0, 5.35], 440, 70, g=.2); b.fly(at("invest") - .1, 9.3, 9.5); b.pops([at("outreach") - .1 + .16 * i for i in range(8)], 520, 20, g=.12)
b.fly(14.3, 14.75, 19.3); b.pops([at("gathers"), at("intelligence"), at("buildings")], 480, 90, g=.26); b.chime(at("specific") - .1, 79, 84, g=.2)
b.pops([at("consistently") + .1 + .16 * i for i in range(3)], 420, 80, g=.22); b.pops([at("agents") - .1 + .08 * i for i in range(8)], 360, 45, g=.16); b.fly(at("prospector") - .3); b.chime(at("prospector") + .05, 83, 88, g=.22)
b.fly(32.25, 32.75, 36.6, 36.85); b.pops([at("gathers", 1), at("intelligence", 1), at("buildings", 1)], 460, 70, g=.22)
n = at("new") - .1; u = at("up", 1) + .3; b.pops([n + (u - n) * i / 6 for i in range(6)], 300, 60, g=.2); b.chime(at("cleaning", 3) - .2, 79, 84, g=.2)
b.fly(41.1); b.press(at("behalf") - .2); b.chime(at("behalf") - .1, 79, 86, g=.2)
b.fly(44.65); put(b.fx, boom(), R(at("24") - .05), .5); b.pops([at("24", 1) + .1 + .06 * i for i in range(10)], 400, 45, g=.11); put(b.fx, boom(), R(at("100") + .1), .6); b.cheer(at("100") + .12)
b.pops([at("new", 1) - .1, at("existing") - .1], 420, 90, g=.24); b.fly(at("actively") - .15, 57.3); b.pops([at("actively") + .15 + 1.35 * i / 11 for i in range(11)], 620, 12, g=.09)
b.fly(58.95, 62.85); b.pops([59.72, 60.62, 61.52], 440, 80, g=.24); b.fly(63.05); b.cheer(63.95); b.pops([64.2, 64.4, 64.6], 480, 60, g=.18)
put(b.fx, whoosh(.7, 250, 4200, .85), R(66.35), .5); put(b.fx, boom(), R(66.85), .7); put(b.fx, shimmer(1.4), R(66.95), .7)
b.mix({"take": 0}, 66.2, (0, 4, 9, 14, 20, 26, 31, 36, 40, 43, 49, 55, 57, 61, 64, 66), room_on_voice=.012)
write([[round(R(a), 2), round(R(e), 2), w] for a, e, w in W])
