"""Music, effects and mix under the owner's own voice, and the captions.  python edit.py … && python score.py   (see ../band.py)"""
import json, os, sys; sys.path.append(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
from band import *; import numpy as np
W = json.loads(open("words.js").read().split("= ", 1)[1].rstrip(";\n")); at = lambda w, n=0: [x[0] for x in W if x[2].lower().strip(".,") == w][n]
SONG = dict(zip([.25 + 2 * i for i in range(23)], (Em, C, G, D, Em, C, G, D, Em, C, Am, D, G, D, Em, C, G, D, Em, C, G, D, Dsus)))
b = Band(48.9, SONG, 1.25, 4.25, 47.25, soft=[(16.25, 21.75), (33.5, 40.25)], lift=[(40.25, 47.25)], rest=[15.75, 39.75, 46.75], tune=(), low=())
cb = at("chargebacks")
b.fly(4.05); b.fly(at("quality") - .25); b.pops([6.0], 480, g=.2); b.chime(at("control"), 83, 88, g=.2); b.cut(7.85, 16.45, 33.5, 40.4)
b.pops([8.6 + .36 * i for i in range(6)], 520, 50, g=.2); [put(b.fx, boom(), cb + d, .34) for d in (0, .24, .46, .68, .92)]; b.press(*[cb + d for d in (0, .24, .46, .68, .92)])
b.pops([at("lack") + .15 + .1 * i for i in range(9)], 300, -8, g=.13); b.fly(21.75, 25.6, 26.9, 29.2); b.pops([22.15, at("conversation") + .1], 560, 60, g=.2); b.pops([25.95 + .12 * i for i in range(4)], 520, 60, g=.2); b.cheer(at("case") + .05)
b.pops([29.6, 30.85, 32.05], 440, 80, g=.22); b.chime(30.1, 74, 71, g=.18); b.fly(30.9, 32.0); b.cheer(32.55); b.pops([at("leveraging"), at("grok bot"), at("claude")], 460, 60, g=.24)
b.pops([at("link"), at("7")], 420, 120, g=.24); b.press(at("using") + .05); b.chime(at("using") + .12, 83, 88, g=.24); put(b.fx, whoosh(.7, 250, 4200, .85), 46.95, .5); put(b.fx, boom(), 47.3, .7); put(b.fx, shimmer(1.4), 47.35, .7)
b.mix({"take": 0}, 48.2, (0, 4, 8, 16, 22, 29, 33, 40, 47, 48))
ts = lambda s, c: f"00:00:{s:06.3f}".replace(".", c); cues = []; g = []
for i, (a, e, w) in enumerate(W):
    g.append((a, e, w)); n = W[i + 1] if i + 1 < len(W) else None
    if n is None or w[-1] in ".," and len(g) > 2 or len(" ".join(x[2] for x in g)) > 34: cues.append((g[0][0], (n[0] - .02) if n and n[0] - e < .5 else e + .2, " ".join(x[2] for x in g).replace("7 day", "7-day"))); g = []
open("captions.srt", "w").write("\n".join(f"{i + 1}\n{ts(a, ',')} --> {ts(e, ',')}\n{w}\n" for i, (a, e, w) in enumerate(cues))); print(len(cues), "captions")
