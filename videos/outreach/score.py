"""Cuts one prospect's voice, then writes music, effects and mix. The instruments are in ../sound.py.

  python3 score.py [prospect key]     needs numpy scipy soundfile ffmpeg, and takes/ (README.md)
Writes audio/<key>/mix.wav (-14 LUFS) and level.js, which film.js reads. 120 BPM, D major, a bar is 2 s.
"""
import json, os, re, sys; H = os.path.dirname(os.path.abspath(__file__)); sys.path.append(os.path.join(H, "..")); os.chdir(H)
from sound import *; import sound
KEY = sys.argv[1] if len(sys.argv) > 1 else "general"; OUT = f"audio/{KEY}"; os.makedirs(OUT, exist_ok=True)
WHO = json.loads(re.sub(r"^.*?window\.PROSPECTS = |;\s*$", "", open("prospects.js").read(), flags=re.S))[KEY]
END = 84; N = sound.start(END)
# where each line sits in the shared take
BODY = {"a1": (.0, 1.31), "a2": (1.55, 2.93), "a3": (3.25, 4.55), "a4": (4.75, 5.97), "a5": (6.22, 6.65), "a6": (7.07, 8.01), "a7": (8.27, 9.59), "a8": (9.74, 10.82), "b1": (11.12, 12.92), "b2": (13.17, 17.81), "b3": (18.12, 19.24), "b4": (19.43, 20.05),
        "c1": (20.25, 21.39), "c2": (21.58, 23.64), "c3": (23.81, 24.71), "c4": (24.79, 25.57), "d1": (25.85, 27.07), "d2": (27.27, 28.11), "d3": (28.37, 30.36), "d4": (30.65, 32.49), "d5": (32.82, 35.09), "d6": (35.42, 37.41),
        "d7": (37.62, 38.93), "d8": (39.2, 40.35), "e1": (40.56, 41.63), "e2": (41.8, 44.73), "f1": (44.9, 46.43), "f2": (46.51, 48.24), "f3": (48.47, 51.62)}
VO = {"o1": .3, "o2": 3.15, "o3": 7.1, "a1": 10.05, "a2": 11.4, "a3": 13.3, "a4": 14.7, "a5": 16.1, "a6": 17.0, "a7": 18.6, "a8": 20.35, "b1": 22.1, "b2": 24.2, "b3": 29.6, "b4": 31.0, "c1": 32.7, "c2": 34.05, "c3": 36.6, "c4": 37.7,
      "d1": 40.2, "d2": 41.5, "d3": 42.8, "d4": 45.1, "d5": 47.45, "d6": 50.1, "d7": 52.5, "d8": 54.1, "e1": 56.4, "e2": 57.8, "f1": 62.3, "f2": 64.0, "f3": 66.1, "z1": 70.3, "z2": 71.1, "z3": 74.7, "z4": 78.7}
def take(name):
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", f"takes/{name}.wav", "-f", "f32le", "-ac", "1", "-ar", str(SR), "-"], capture_output=True, check=True).stdout; return np.frombuffer(raw, np.float32).astype(float)
shared, own = take("body"), take(KEY); lines = {k: (shared, *v) for k, v in BODY.items()} | {k: (own, *v) for k, v in WHO["cuts"].items()}; dur = {k: b - a for k, (_, a, b) in lines.items()}
for chain in (("o1", "o2", "o3"), ("z1", "z2", "z3", "z4")):  # a long name pushes that person's later lines back
    for a, b in zip(chain, chain[1:]): VO[b] = max(VO[b], VO[a] + dur[a] + .18)
order = sorted(VO, key=VO.get); assert VO["o3"] + dur["o3"] < 9.6 and VO["z4"] + dur["z4"] < 83, "the personal lines are too long"
for a, b in zip(order, order[1:]): assert VO[a] + dur[a] <= VO[b] + .02, f"{a} runs into {b} by {VO[a] + dur[a] - VO[b]:.2f} s"
def lvl(x): return np.sqrt(np.mean(x[np.abs(x) > .02] ** 2))
vo = np.zeros(N); gains = {id(shared): .12 / lvl(shared), id(own): .12 / lvl(own)}  # one gain a take, so the delivery keeps its own rise and fall
for k, t in VO.items():
    src, a, b = lines[k]; x = src[int(a * SR):int(b * SR)] * gains[id(src)]; x = x * env(len(x), .012, .04); i = int(t * SR); vo[i:i + len(x)] += x
vo = filt(vo, 80, "high"); vo = vo + .16 * filt(vo, 3400, "high", 1) - .10 * filt(vo, [220, 420], "band", 1); lev = np.sqrt(np.maximum(filt(vo ** 2, 14, o=1), 1e-9)); vo *= np.minimum(1, (.13 / np.maximum(lev, 1e-4)) ** .5)
e = np.sqrt(np.maximum(filt(vo ** 2, 9, o=1), 0))[::SR // 60]; e = np.clip(e / np.percentile(e[e > .02], 92), 0, 1) ** .8
CUE = {"pitched": VO["o2"] + .95, "not": VO["o3"], "b2": VO["b2"], "covered": VO["b4"] + .1, "z2": VO["z2"], "z3": VO["z3"], "done": VO["z3"] + dur["z3"] - .16}
open(f"{OUT}/level.js", "w").write("window.LEVEL = [" + ",".join(f"{v:.2f}".lstrip("0") or "0" for v in e) + "];\nwindow.CUE = " + json.dumps({k: round(v, 2) for k, v in CUE.items()}) + ";\n")

# ---- harmony, one chord a bar: (voicing, bass)
D, A7, Bm, G, Em, Asus = ([50, 57, 62, 66, 69], 38), ([49, 57, 61, 64, 69], 37), ([47, 57, 62, 66, 69], 35), ([43, 55, 59, 62, 69], 31), ([52, 55, 59, 62, 66], 40), ([45, 57, 62, 64, 69], 33)
SONG = dict(zip(range(0, 82, 2), (D, G, Bm, Asus, G,  Bm, Em, Bm, Em, Bm, Asus,  D, A7, Bm, G, D,  G, Bm, G, Asus,  D, A7, Bm, G, D, A7, Bm, Asus,  G, D, Asus,  Bm, G, Em, Asus,  D, A7, Bm, G, D, A7)))
HELLO, DRAB, SAY, MORNING, QUIET, LIFT = (lambda t: t < 10), (lambda t: 10 <= t < 22), (lambda t: 32 <= t < 40), (lambda t: 40 <= t < 56), (lambda t: 62 <= t < 70), (lambda t: 22 <= t < 32 or 56 <= t < 62 or 70 <= t < 82)
P, K, B, A, HH, V, FX = (bus() for _ in range(7))
for t, (c, r) in SONG.items():
    h, x, q, up = HELLO(t), DRAB(t), QUIET(t) or SAY(t), LIFT(t)
    put(P, filt(pad(c + ([c[2] + 12] if up else []), 2.45), 620 if x else 1100 if q else 2700 if up else 1700 if h else 2000), t, .62 if x else .74)
    if x: put(B, bass(r, .5), t, .30); put(B, bass(r, .5), t + 1, .24)
    elif h or q: put(B, bass(r, 1.9), t, .36)
    else: [put(B, bass(r + (12 if o in (.75, 1.75) and r < 36 else 0), d), t + o, .5) for o, d in ((0, .42), (.75, .2), (1.0, .4), (1.5, .2), (1.75, .2))]
    if x: continue  # the other platform gets no tune
    for i, m in enumerate([c[2], c[3], c[4], c[3] + 12, c[2] + 12, c[4], c[3], c[4]]):
        if q and i % 2: continue
        put(A, pluck(m, .8, 1.0 if up else .7), t + i * .25, (.17 if h or q else .20) * (1 if i % 4 == 0 else .72), .55 * np.sin(i * 2.1))
for t in np.arange(10, 21.5, .5): put(HH, filt(clap(), 1800, "high"), t, .10 if t % 1 else .16, .2)  # a clock, not a beat
beats = [t for t in np.arange(4, 82, .5) if not (DRAB(t) or SAY(t) or QUIET(t) or 6.5 <= t < 10 or any(a <= t < a + .5 for a in (31.5, 55.5, 61.5)) or 72.5 <= t < 74.5)]  # no drums under the company name
for t in beats:
    soft = t < 10; put(K, kick(), t, .5 if soft else .80); put(HH, hat(.045), t + .25, .14 if soft else .21, .15)
    if not soft and int(round(t * 2)) % 2: put(HH, clap(), t, .28)
    if not soft: [put(HH, shaker(), t + k * .125, .10 if k % 2 else .15, -.35) for k in range(4)]
for t in (*np.arange(32.5, 40, 1.0), *np.arange(62.5, 69.5, 1.0)): put(HH, filt(clap(), 1500, "high"), t, .12, .3)
for a in (21.5, 39.5, 69.5): [put(HH, clap(), a + i / 12, .06 + .03 * i) for i in range(6)]
for t, m in ((0, 78), (1, 81), (3, 86), (22, 81), (23, 78), (24, 81), (25.5, 83), (27, 81), (28, 86), (40, 78), (42, 81), (44.5, 78), (47, 81), (49.5, 83), (52, 81), (53, 86), (58, 81), (58.75, 86), (60, 83), (61, 81)): put(V, bell(m), t, .09, -.25)
for t, m in ((70, 81), (70.75, 78), (71.5, 76), (72, 78), (73, 74), (74, 81), (74.75, 83), (75.5, 81), (76, 78), (77, 76), (78, 81), (78.75, 78), (79.5, 76), (80, 78), (81, 81)): put(V, bell(m, 1.8), t, .115, .2)
put(P, filt(pad(D[0] + [74], 3.0), 2600), 81.8, .75); put(B, bass(38, 2.0), 82, .4); put(K, kick(), 82, .65)
for i, m in enumerate((62, 69, 74, 78, 81, 86)): put(V, bell(m, 1.8), 82 + i * .055, .12, -.5 + i * .2)

# ---- sound effects, timed to film.js
put(FX, shimmer(), .1, .5); put(FX, whoosh(.9, 1800, 9000, .45), .6, .08)
# 1: software piles up, and goes
OUTT, NOT = CUE["pitched"], CUE["not"]
for i in range(8): t = OUTT + (NOT - .75 - OUTT) * (i / 8) ** .85; put(FX, whoosh(.45, 400, 2600, .5), t - .05, .16, -.4); put(FX, popfx(210 + 18 * i, 1.15, .1), t + .1, .26, -.4 + .08 * i)
put(FX, whoosh(.9, 260, 5600, .4), NOT - .15, .75, -.3); put(FX, boom(), NOT + .5, .45)
# 2: the platform. Dull taps, one for each thing left to you
put(FX, whoosh(1.0, 180, 1600, .42), 9.3, .5); put(FX, ding(74, d=.7), 10.25, .26); put(FX, whoosh(.5, 300, 1800, .5), 11.7, .2)
for i in range(3): put(FX, popfx(300, 1.05, .09), 12.35 + i * .16, .30)
put(FX, whoosh(.7, 250, 1700, .4), 12.7, .24)
for t in (13.3, 14.7, 16.1, 17.0): put(FX, popfx(240, 1.1, .09), t, .22, .3)
for t in (14.5, 15.85, 16.95, 18.0): put(FX, popfx(140, 1.05, .13), t, .55, .3); put(FX, click(), t, .22, .3)
for i in range(5): put(FX, popfx(330 + 22 * i, 1.15, .08), 14.85 + i * .2, .20, -.4)
[put(FX, click(), 13.3 + 4.7 * k, .05) for k in np.linspace(0, 1, 34)]; put(FX, whoosh(.7, 250, 1700, .4), 18.25, .24); put(FX, boom(), 21.15, .30)
# 3: the same four, done
put(FX, rise(1.3), 20.7, .26); put(FX, whoosh(1.0, 260, 5200, .42), 21.8, .6); put(FX, shimmer(), 22.3, .8)
for i, g in enumerate((.2, 1.75, 2.75, 3.7)): t = CUE["b2"] + g + .42; put(FX, ding((74, 78, 81, 86)[i], d=1.0), t, .30, .4); put(FX, popfx(560 + 70 * i), t, .20, .4)
put(FX, whoosh(.9, 260, 4600, .42), 29.1, .5); put(FX, ding(83, 88, d=.9), 30.12, .34); put(FX, popfx(210, 1.2, .16), 30.72, .4); put(FX, ding(78, 81, 86, 90, gap=.085, d=1.2), CUE["covered"], .34); put(FX, shimmer(1.7), CUE["covered"], .55)
# 4: the difference
put(FX, whoosh(1.0, 260, 4600, .42), 31.8, .6); put(FX, boom(), 32.2, .4); put(FX, boom(), 36.6, .42); put(FX, ding(78, 81, 86, gap=.09, d=1.3), 38.35, .26)
# 5: one morning
put(FX, whoosh(1.0, 260, 4600, .42), 39.3, .6); put(FX, whoosh(.6, 300, 2400, .5), 41.05, .26, -.4); put(FX, popfx(130, 1.05, .14), 41.75, .5, -.4); put(FX, popfx(520), 43.65, .2, -.3)
for i, (t, d) in enumerate(((42.8, 44.35), (45.1, 46.55), (47.45, 49.25), (50.1, 51.5))): put(FX, whoosh(.6, 500, 3800, .4), t - .05, .22, .3); put(FX, popfx(480 + 50 * i), t + .1, .20, .3); put(FX, ding((74, 78, 81, 86)[i], (78, 81, 86, 90)[i], gap=.085, d=1.1), d, .32, .2)
put(FX, boom(), 54.35, .34); put(FX, shimmer(1.7), 54.4, .5)
# 6: the lever
put(FX, whoosh(1.0, 260, 4600, .42), 55.3, .6); [put(FX, popfx(260 + 30 * i, 1.15, .1), 56.2 + i * .07, .24, .4) for i in range(6)]; put(FX, popfx(120, 1.05, .2), 57.15, .75, -.4); put(FX, boom(), 57.16, .65); put(FX, whoosh(1.0, 300, 5200, .5), 57.2, .45, .3); put(FX, shimmer(), 57.7, .7)
# 7: your rules
put(FX, whoosh(1.0, 260, 4600, .42), 61.4, .55); put(FX, boom(), 62.0, .4)
for t in (63.95, 64.85): put(FX, whoosh(.6, 500, 3800, .4), t - .05, .20, .3); put(FX, popfx(560), t + .1, .2, .3)
put(FX, whoosh(.8, 300, 4200, .42), 65.8, .4); put(FX, ding(81, 84, d=.9), 66.45, .26, .3); put(FX, click(), 68.75, .5, .3); put(FX, ding(81, 86, gap=.085, d=1.0), 68.8, .26, .3)
# 8: the ask
put(FX, whoosh(1.0, 260, 4600, .42), 69.5, .6); put(FX, boom(), 70.0, .5)
for i in range(3): t = CUE["z2"] + 1.15 + i * .4; put(FX, popfx(520 + 70 * i), t, .22, .3); put(FX, whoosh(.6, 500, 3800, .4), t - .05, .14); put(FX, ding((78, 81, 86)[i], d=1.0), CUE["done"] + .06 + i * .16, .28, .3)
put(FX, whoosh(.9, 260, 4600, .42), 78.2, .42); put(FX, popfx(560), 79.2, .26); put(FX, ding(81, 86, d=1.2), 79.25, .26)
for t in (80.2, 82.2): put(FX, whoosh(.9, 1800, 9000, .45), t, .08)

# ---- space and glue
hall, room = ir(2.6, 5200), ir(.7, 6000); duck = pump(beats)
music = (P * .62 + wet(P, hall) * .30) * duck + B * (.35 + .65 * duck) * .62 + K * .60 + HH * .62 + wet(HH, room) * .10 + A * .95 + delay(A, .375) * .6 + wet(A, hall) * .34 + V + delay(V, .375) * .5 + wet(V, hall) * .6
speech = talking(vo); music *= (1 - .64 * np.clip(speech * 1.3, 0, 1))[:, None]; fx = (FX * .55 + wet(FX, hall) * .16) * (1 - .62 * np.clip(speech * 1.3, 0, 1))[:, None]
v2 = np.stack([vo, vo], 1); mix = music * .40 + fx * .74 + v2 * 1.85 + wet(v2, room) * .05
mix = filt(mix, 28, "high") * curve([(0, 0), (.04, 1), (82.6, 1), (END, 0)])[:, None]; master(mix, f"{OUT}/mix.wav")
on = speech > .5; db = lambda x: round(20 * np.log10(np.sqrt(np.mean(x ** 2)) + 1e-9), 1); print(KEY, "| while he speaks: voice", db(v2[on] * 1.85), " music", db(music[on] * .40), " effects", db(fx[on] * .74), "|", CUE)
