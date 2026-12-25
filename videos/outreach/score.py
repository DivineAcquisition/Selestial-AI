"""Cuts one prospect's voice, then writes music, effects and mix. The instruments are in ../sound.py.

  python3 score.py [prospect key]     needs numpy scipy soundfile ffmpeg, and takes/ (README.md)
Writes audio/<key>/mix.wav (-14 LUFS) and level.js, which film.js reads. 120 BPM, D major, a bar is 2 s.
"""
import json, os, re, sys; H = os.path.dirname(os.path.abspath(__file__)); sys.path.append(os.path.join(H, "..")); os.chdir(H)
from sound import *; import sound
KEY = sys.argv[1] if len(sys.argv) > 1 else "general"; OUT = f"audio/{KEY}"; os.makedirs(OUT, exist_ok=True)
WHO = json.loads(re.sub(r"^.*?window\.PROSPECTS = |;\s*$", "", open("prospects.js").read(), flags=re.S))[KEY]
END = 86; N = sound.start(END)
# where each line sits in the shared take
BODY = {"q1": (.0, .8), "q2": (1.07, 4.86), "q3": (5.28, 6.1), "q4": (6.66, 9.4), "q5": (9.55, 11.95), "m1": (12.38, 14.02), "m2": (14.15, 17.2), "m3": (17.38, 18.4),
        "s1": (18.67, 20.5), "s2": (20.67, 23.08), "s3": (23.2, 25.0), "s4": (25.28, 27.32), "s5": (27.43, 28.93), "s6": (29.13, 31.6), "d1": (31.85, 34.33), "d2": (34.53, 39.42), "d3": (39.62, 40.58),
        "d4": (40.71, 41.36), "d5": (41.5, 43.1), "f1": (43.44, 46.5), "f2": (46.7, 51.75)}
VO = {"o1": .45, "o2": 2.3, "q1": 8.15, "q2": 9.0, "q3": 13.0, "q4": 14.2, "q5": 17.1, "m1": 20.3, "m2": 22.15, "m3": 25.5, "s1": 28.5, "s2": 30.5, "s3": 34.05, "s4": 37.1, "s5": 41.95, "s6": 43.5,
      "d1": 46.25, "d2": 50.1, "d3": 55.95, "d4": 57.2, "d5": 58.1, "f1": 60.35, "f2": 63.55, "c1": 70.4, "c2": 72.2, "c3": 73.75, "c4": 79.45, "c5": 81.75}
def take(name):
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", f"takes/{name}.wav", "-f", "f32le", "-ac", "1", "-ar", str(SR), "-"], capture_output=True, check=True).stdout; return np.frombuffer(raw, np.float32).astype(float)
shared, own = take("body"), take(KEY); lines = {k: (shared, *v) for k, v in BODY.items()} | {k: (own, *v) for k, v in WHO["cuts"].items()}; dur = {k: b - a for k, (_, a, b) in lines.items()}
if (late := VO["c3"] + dur["c3"] + .3 - VO["c4"]) > 0: VO["c4"] += late  # a long company name pushes the last lines back
VO["c5"] = max(VO["c5"], VO["c4"] + dur["c4"] + .2); order = sorted(VO, key=VO.get)
for a, b in zip(order, order[1:]): assert VO[a] + dur[a] <= VO[b] + .02, f"{a} runs into {b} by {VO[a] + dur[a] - VO[b]:.2f} s"
def lvl(x): return np.sqrt(np.mean(x[np.abs(x) > .02] ** 2))
vo = np.zeros(N); gains = {id(shared): .12 / lvl(shared), id(own): .12 / lvl(own)}  # one gain a take, so the delivery keeps its own rise and fall
for k, t in VO.items():
    src, a, b = lines[k]; x = src[int(a * SR):int(b * SR)] * gains[id(src)]; x = x * env(len(x), .012, .04); i = int(t * SR); vo[i:i + len(x)] += x
vo = filt(vo, 80, "high"); vo = vo + .16 * filt(vo, 3400, "high", 1) - .10 * filt(vo, [220, 420], "band", 1); lev = np.sqrt(np.maximum(filt(vo ** 2, 14, o=1), 1e-9)); vo *= np.minimum(1, (.13 / np.maximum(lev, 1e-4)) ** .5)
e = np.sqrt(np.maximum(filt(vo ** 2, 9, o=1), 0))[::SR // 60]; e = np.clip(e / np.percentile(e[e > .02], 92), 0, 1) ** .8
show = VO["c3"] + dur["c3"] * .53  # “and I'll show you”
CUE = {"company": VO["o2"] + dur["o2"] - 1.0, "text": VO["q2"] + .85, "c2": VO["c2"] + .03, "c3": VO["c3"] + .02, "show": show, "c5": VO["c5"]}
open(f"{OUT}/level.js", "w").write("window.LEVEL = [" + ",".join(f"{v:.2f}".lstrip("0") or "0" for v in e) + "];\nwindow.CUE = " + json.dumps({k: round(v, 2) for k, v in CUE.items()}) + ";\n")

# ---- harmony, one chord a bar: (voicing, bass)
D, A7, Bm, G, Em, Asus = ([50, 57, 62, 66, 69], 38), ([49, 57, 61, 64, 69], 37), ([47, 57, 62, 66, 69], 35), ([43, 55, 59, 62, 69], 31), ([52, 55, 59, 62, 66], 40), ([45, 57, 62, 64, 69], 33)
SONG = dict(zip(range(0, 84, 2), (D, G, Bm, A7,  Bm, G, Em, Bm, G, Asus,  D, A7, Bm, G,  D, A7, Bm, G,  D, Em, G,  Bm, A7,  Bm, G, Em, Bm, G, Asus, D,  Bm, G, Em, Bm, Asus,  D, G, A7, Bm, G, D, A7)))
HELLO, TENSE, QUIET, LIFT = (lambda t: t < 8), (lambda t: 8 <= t < 20 or 46 <= t < 57), (lambda t: 60 <= t < 70), (lambda t: 70 <= t < 84)
P, K, B, A, HH, V, FX = (bus() for _ in range(7))
for t, (c, r) in SONG.items():
    h, q, x, up = HELLO(t), QUIET(t), TENSE(t), LIFT(t)
    put(P, filt(pad(c + ([c[2] + 12] if up else []), 2.45), 1000 if q else 1250 if x else 2700 if up else 1700 if h else 2100), t, .72 if q or x else .78)
    if h or q or 20 <= t < 24: put(B, bass(r, 1.9), t, .36)
    elif x and t < 20: put(B, bass(r, 1.9), t, .30)
    elif x: [put(B, bass(r, .2), t + o, .40) for o in np.arange(0, 2, .25)]
    else: [put(B, bass(r + (12 if o in (.75, 1.75) and r < 36 else 0), d), t + o, .5) for o, d in ((0, .42), (.75, .2), (1.0, .4), (1.5, .2), (1.75, .2))]
    for i, m in enumerate([c[2], c[3], c[4], c[3] + 12, c[2] + 12, c[4], c[3], c[4]]):
        if (q or x) and i % 2: continue
        put(A, pluck(m, .8, 1.0 if up else .7), t + i * .25, (.20 if not (h or q) else .17) * (1 if i % 4 == 0 else .72), .55 * np.sin(i * 2.1))
beats = [t for t in np.arange(4, 84, .5) if not (8 <= t < 24 or QUIET(t) or 46 <= t < 50 or any(a <= t < a + .5 for a in (7.5, 27.5, 45.5, 56.5, 59.5)))]
for t in beats:
    soft = t < 8; put(K, kick(), t, .5 if soft else .60 if TENSE(t) else .80); put(HH, hat(.045), t + .25, .14 if soft else .21, .15)
    if t >= 24 and int(round(t * 2)) % 2 and not TENSE(t): put(HH, clap(), t, .28)
    if t >= 24: [put(HH, shaker(), t + k * .125, .10 if k % 2 else .15, -.35) for k in range(4)]
for t in (*np.arange(8, 15, 1.0), *np.arange(46.5, 50, 1.0), *np.arange(60.5, 69.5, 1.0)): put(HH, filt(clap(), 1500, "high"), t, .13, .3)
for a in (27.5, 56.5, 69.5): [put(HH, clap(), a + i / 12, .06 + .03 * i) for i in range(6)]
for t, m in ((0, 78), (1, 81), (3, 86), (5, 83), (6.5, 81), (24, 74), (25, 78), (26, 81), (36, 81), (37, 78), (38, 79), (39.5, 78), (40.5, 83), (42, 81), (43, 78), (44, 76), (57, 81), (57.5, 86), (59, 83)): put(V, bell(m), t, .09, -.25)
for t, m in ((70, 81), (70.75, 78), (71.5, 76), (72, 78), (73, 74), (74, 81), (74.75, 83), (75.5, 81), (76, 78), (77, 76), (78, 81), (78.75, 78), (79.5, 76), (80, 78), (81, 76), (82, 83), (83, 81)): put(V, bell(m, 1.8), t, .115, .2)
put(P, filt(pad(D[0] + [74], 3.0), 2600), 83.6, .75); put(B, bass(38, 2.2), 84, .4); put(K, kick(), 84, .65)
for i, m in enumerate((62, 69, 74, 78, 81, 86)): put(V, bell(m, 2.0), 84 + i * .055, .12, -.5 + i * .2)

# ---- sound effects, timed to film.js
put(FX, shimmer(), .1, .5); put(FX, whoosh(.9, 1800, 9000, .45), .5, .08); put(FX, ding(81, 86, d=1.2), CUE["company"], .22); put(FX, whoosh(.9, 1800, 9000, .45), CUE["company"], .10)
# 8-20: a text, the rest of the day, and the evening
put(FX, whoosh(1.0, 260, 4600, .42), 7.3, .55); put(FX, ding(83, 88, d=.8), CUE["text"] + .03, .34, .2); [put(FX, popfx(150, 1.05, .05), CUE["text"] + i * .05, .16) for i in range(6)]
for t, p, m in ((10.85, -.1, 74), (11.45, .5, 78), (12.05, -.1, 76)): put(FX, popfx(620), t, .20, p); put(FX, ding(m, d=.6), t + .03, .16, p)
put(FX, whoosh(1.7, 180, 2600, .6), 14.95, .42); [put(FX, click(), 15.05 + 1.4 * k ** .8, .10) for k in np.linspace(0, 1, 26)]
put(FX, ding(74, 73, gap=.16, d=1.1), 18.23, .34); put(FX, boom(), 18.23, .22)
put(FX, rise(1.2), 18.6, .34); put(FX, whoosh(.7, 250, 4200, .85), 19.2, .6); put(FX, boom(), 19.95, .85); put(FX, shimmer(), 19.98, .9)
# 20-60: the product film's scenes, 12 s later
for t, g in ((21.7, .35), (24.7, .55), (27.45, .55), (35.85, .6), (41.75, .6), (45.8, .4), (54.85, .6), (59.75, .65), (69.75, .65)): put(FX, whoosh(1.0, 260, 4600, .42), t, g)
for t in (24.95, 31.4, 40.4, 43.7, 47.2, 50.15, 56.95): put(FX, whoosh(.7, 500, 3800, .4), t, .24)
for r in range(4):
    for c in (0, 1): put(FX, popfx(480 + 70 * r + 40 * c), 22.35 + r * .16 + c * .08, .18, -.4 + .8 * c)
for t, f in ((28.75, 560), (30.55, 500), (32.9, 760), (36.3, 480), (55.2, 480), (54.15, 700)): put(FX, popfx(f), t, .28, .2)
for t in (27.25, 35.0, 45.9, 64.35, 68.1): put(FX, click(), t, .5)
for t in (38.72, 40.08, 56.62): put(FX, popfx(320, 1.5, .09), t, .30); put(FX, click(), t, .22)
[put(FX, click(), t, .05 + .02 * rng.random(), .3) for t in np.arange(30.95, 32.7, .07)]
for a in (37.45, 39.0): [put(FX, click(), a + .7 * k, .05) for k in (.05, .16, .26, .36, .46, .58, .72, .9)]
for t, m in ((32.35, (81, 86)), (35.42, (78, 81, 86)), (40.45, (78, 81, 86, 90)), (44.0, (81,)), (44.35, (86,)), (57.98, (74, 78, 81, 86))): put(FX, ding(*m, gap=.085, d=1.2), t, .30)
for t in (40.6, 57.98): put(FX, shimmer(1.7), t, .5); put(FX, popfx(980, 1.5, .08), t, .14)
for i in range(9): put(FX, popfx(420 + 30 * i, 1.3, .07), 42.36 + i * .035, .09, -.5 + .12 * i)
put(FX, boom(), 43.5, .24); put(FX, popfx(210, 1.2, .16), 43.5, .45); put(FX, ding(62, 61, gap=.2, d=1.0), 47.95, .32); put(FX, boom(), 47.95, .30)
for i in range(6): put(FX, popfx(150, 1.05, .06), 47.98 + i * .07, .28)
put(FX, whoosh(.75, 300, 2600, .5), 49.4, .32); put(FX, popfx(200, 1.2, .16), 50.14, .40)
for i, t in enumerate((50.55, 51.2, 53.0, 53.6, 54.1)): put(FX, ding([74, 76, 78, 81, 83][i], d=.8), t, .24, .4); put(FX, popfx(560 + 60 * i), t, .15, .4)
for i in range(5): put(FX, popfx(380 + 45 * i, 1.2, .08), 51.25 + i * .32, .15, -.3)
put(FX, popfx(210, 1.2, .16), 57.97, .5); put(FX, rise(1.0), 56.0, .20)
# 60-70: your rules
put(FX, boom(), 60.0, .45); put(FX, whoosh(.7, 500, 3800, .4), 61.7, .24); put(FX, ding(78, 83, gap=.085, d=1.2), 68.3, .30)
for i in range(4): put(FX, popfx(520 + 60 * i, 1.3, .07), 64.44 + i * .07, .15, .3)
# 70-86: the ask
put(FX, boom(), 70.0, .55); put(FX, shimmer(), 70.1, .4)
for i, t in enumerate((74.75, 75.2, 75.65)): put(FX, popfx(520 + 70 * i), t, .24, .3); put(FX, whoosh(.6, 500, 3800, .4), t - .05, .16)
for i in range(3): put(FX, popfx(640 + 90 * i, 1.4, .1), CUE["show"] + .47 + i * .34, .22, .3); put(FX, ding((78, 81, 86)[i], d=1.0), CUE["show"] + .5 + i * .34, .24, .3)
put(FX, whoosh(.9, 260, 4600, .42), 78.85, .45); put(FX, popfx(560), 79.95, .28); put(FX, ding(81, 86, d=1.2), 80.0, .28); put(FX, popfx(520), CUE["c5"], .22, .3)
for t in (81.0, 83.6): put(FX, whoosh(.9, 1800, 9000, .45), t, .08)

# ---- space and glue
hall, room = ir(2.6, 5200), ir(.7, 6000); duck = pump([t for t in beats if not TENSE(t)])
music = (P * .62 + wet(P, hall) * .30) * duck + B * (.35 + .65 * duck) * .62 + K * .60 + HH * .62 + wet(HH, room) * .10 + A * .95 + delay(A, .375) * .6 + wet(A, hall) * .34 + V + delay(V, .375) * .5 + wet(V, hall) * .6
speech = talking(vo); music *= (1 - .58 * np.clip(speech * 1.25, 0, 1))[:, None]; fx = (FX * .55 + wet(FX, hall) * .16) * (1 - .35 * np.clip(speech * 1.2, 0, 1))[:, None]
v2 = np.stack([vo, vo], 1); mix = music * .40 + fx * .74 + v2 * 1.85 + wet(v2, room) * .05
mix = filt(mix, 28, "high") * curve([(0, 0), (.04, 1), (84.6, 1), (END, 0)])[:, None]; master(mix, f"{OUT}/mix.wav")
on = speech > .5; db = lambda x: round(20 * np.log10(np.sqrt(np.mean(x ** 2)) + 1e-9), 1); print(KEY, "| while he speaks: voice", db(v2[on] * 1.85), " music", db(music[on] * .40), " effects", db(fx[on] * .74), "|", CUE)
