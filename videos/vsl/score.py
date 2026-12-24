"""Music, sound effects and mix for the product film, on the instruments in ../sound.py.

  pip install numpy scipy soundfile && python voice.py <models> && python score.py
Writes audio/mix.wav (48 kHz stereo). 120 BPM, D major, a bar is 2 s, so every cut in film.js is on the grid.
"""
import os, sys; sys.path.append(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
from sound import *; import sound
END = 120; N = sound.start(END)
VO = {"a1": .5, "a2": 2.45, "b1": 8.5, "b2": 9.95, "b3": 13.45, "c1": 16.55, "c2": 18.25, "c3": 22.1, "c4": 24.45, "c5": 28.35, "c6": 30.25, "d1": 34.25, "d2": 38.15, "d3": 45.15, 
      "q1": 48.4, "q2": 52.6, "q3": 55.4, "q4": 58.7, "r1": 62.45, "r2": 65.65, "r3": 68.0, "e2": 72.4, "e1": 77.4, "m1": 82.45, "m2": 84.1, "m3": 88.55,
      "f1": 92.45, "f2": 94.25, "g1": 100.45, "g2": 103.55, "h1": 108.5, "h2": 110.65, "h3": 113.5}

# ---- harmony, one chord a bar: (voicing, bass)
D, A7, Bm, G, Em, Asus = ([50, 57, 62, 66, 69], 38), ([49, 57, 61, 64, 69], 37), ([47, 57, 62, 66, 69], 35), ([43, 55, 59, 62, 69], 31), ([52, 55, 59, 62, 66], 40), ([45, 57, 62, 64, 69], 33)
SONG = {8: D, 10: A7, 12: Bm, 14: G, 16: D, 18: A7, 20: Bm, 22: G, 24: D, 26: Em, 28: G, 30: Bm, 32: A7, 34: Bm, 36: G, 38: Em, 40: Bm, 42: G, 44: Asus, 46: D,
        48: G, 50: A7, 52: Bm, 54: G, 56: Em, 58: D, 60: Asus, 62: G, 64: Bm, 66: D, 68: Em, 70: A7, 72: G, 74: A7, 76: Bm, 78: G, 80: Asus, 82: D, 84: A7, 86: Bm, 88: G, 90: Asus,
        92: Bm, 94: G, 96: Em, 98: Asus, 100: D, 102: A7, 104: Bm, 106: G, 108: D, 110: A7, 112: G, 114: D}
QUIET, TENSE, LIFT, SOFT = (lambda t: 92 <= t < 100), (lambda t: 34 <= t < 45), (lambda t: 82 <= t < 90 or 100 <= t < 116), (lambda t: 62 <= t < 65.5)  # SOFT: she is asked how it went
P, K, B, A, H, V = bus(), bus(), bus(), bus(), bus(), bus()
# 0-8: the phone never stops. Low chords, and a clock that speeds up.
for i, c in enumerate(([47, 54, 59, 62], [43, 55, 59, 62], [45, 57, 61, 64], [45, 57, 62, 64])): put(P, filt(pad(c, 2.5), 700 + 330 * i), i * 2, .55 + .1 * i)
for i in range(int(6.8 / .25)):
    t = i * .25
    if t < 4.5 and i % 2: continue
    put(A, pluck([71, 74, 78, 74][i % 4] - (0 if t > 3.5 else 12), .5, .5 + t / 8), t, .10 + .02 * t, .5 * (-1) ** i)
for t, (c, r) in SONG.items():
    q, x, up = QUIET(t), TENSE(t), LIFT(t)
    put(P, filt(pad(c + ([c[2] + 12] if up else []), 2.45), 1000 if q else 1300 if x else 2900 if up else 2100), t, .72 if q or x else .78)
    if t < 12 or q or SOFT(t): put(B, bass(r, 1.9), t, .38)
    elif x: [put(B, bass(r, .2), t + o, .40) for o in np.arange(0, 2, .25)]  # a pulse that will not settle
    else: [put(B, bass(r + (12 if o in (.75, 1.75) and r < 36 else 0), d), t + o, .5) for o, d in ((0, .42), (.75, .2), (1.0, .4), (1.5, .2), (1.75, .2))]
    for i, m in enumerate([c[2], c[3], c[4], c[3] + 12, c[2] + 12, c[4], c[3], c[4]]):
        if (q or x) and i % 2: continue
        put(A, pluck(m + (0 if x else 12), .8, 1.0 if up else .7), t + i * .25, (.20 if t >= 16 else .15) * (1 if i % 4 == 0 else .72), .55 * np.sin(i * 2.1))
beats = [t for t in np.arange(12, 116, .5) if not (QUIET(t) or SOFT(t) or any(a <= t < a + .5 for a in (15.5, 33.5, 44.5, 61.5, 81.5, 107.5)) or 34 <= t < 38)]
for t in beats:
    put(K, kick(), t, .60 if TENSE(t) else .82); put(H, hat(.045), t + .25, .22, .15)
    if t >= 16 and int(round(t * 2)) % 2 and not TENSE(t): put(H, clap(), t, .30)
    if t >= 16: [put(H, shaker(), t + k * .125, .10 if k % 2 else .15, -.35) for k in range(4)]
for t in np.arange(34.5, 38, 1.0): put(H, filt(clap(), 1500, "high"), t, .15, .3)
for t in (*np.arange(62.5, 65.5, 1.0), *np.arange(92.5, 99.5, 1.0)): put(H, filt(clap(), 1500, "high"), t, .14, .3)
for a in (15.5, 44.5, 61.5, 81.5, 99.5, 107.5): [put(H, clap(), a + i / 12, .06 + .03 * i) for i in range(6)]
# a small tune: a question in the first half, answered when everything is covered, and in full over the last lift
for t, m in ((12, 74), (13, 78), (14, 81), (24, 81), (25, 78), (26, 79), (27.5, 78), (28.5, 83), (30, 81), (31, 78), (32, 76), (45, 78), (45.5, 81), (46, 86), (47, 81),
             (52, 78), (53, 81), (54, 83), (55.5, 81), (58.5, 86), (59, 83), (60, 81), (62, 74), (63, 78), (64, 81), (65.75, 86), (66.25, 90), (67, 86), (68.5, 83), (70, 81),
             (72, 78), (73.5, 81), (75, 78), (77, 81), (78.5, 83), (80, 81), (82, 86), (83, 81), (84, 85), (85, 81), (86, 78), (87, 81), (88, 83), (89.75, 86), (90.5, 81)): put(V, bell(m), t, .09, -.25)
for t, m in ((100, 81), (100.75, 78), (101.5, 76), (102, 78), (103, 74), (104, 81), (104.75, 83), (105.5, 81), (106, 78), (107, 76), (108, 81), (108.75, 78), (109.5, 76), (110, 78), (111, 76), (112, 83), (113, 81), (114, 78), (115, 81)): put(V, bell(m, 1.8), t, .125, .2)
# 116-120: home
put(P, filt(pad(D[0] + [74], 4.0), 2600), 116, .85); put(B, bass(38, 2.6), 116, .42); put(K, kick(), 116, .7)
for i in range(12): put(A, pluck(D[0][2 + i % 3] + 12, .9, .8), 116 + i * .25, .15 * (1 - i / 14), .5 * (-1) ** i)
for i, m in enumerate((62, 69, 74, 78, 81, 86)): put(V, bell(m, 2.4), 117 + i * .055, .12, -.5 + i * .2)

# ---- sound effects, timed to film.js
FX = bus()
# 1: messages pile up, then fold into one point of light
for i, t in enumerate((2.95, 3.4, 3.8, 4.15, 4.45, 4.72, 4.96, 5.17, 5.36, 5.53, 5.68, 5.82, 5.95)): p = -.7 + .11 * i; put(FX, ding(int(rng.choice([78, 81, 83, 86])), int(rng.choice([83, 86, 88])), d=.5), t + .03, .20 if i < 5 else .15, p); put(FX, popfx(660 + 35 * i), t, .16, p)
put(FX, rise(1.9), 5.05, .42); put(FX, whoosh(.8, 250, 4200, .85), 6.2, .7); put(FX, boom(), 6.95, .5); put(FX, whoosh(.6, 700, 8000, .85), 7.45, .5); put(FX, boom(), 7.95, .85); put(FX, shimmer(), 7.98, 1.0)
# every change of scene
for t, g in ((9.7, .35), (12.7, .6), (15.45, .55), (23.85, .6), (29.75, .6), (33.8, .4), (42.85, .6), (47.75, .6), (51.75, .6), (61.75, .6), (71.75, .6), (76.8, .6), (81.75, .6), (91.75, .65), (99.75, .65), (107.75, .6)): put(FX, whoosh(1.0, 260, 4600, .42), t, g)
# parts flying in
for t in (12.95, 19.4, 28.4, 31.7, 35.2, 38.15, 44.95, 79.3, 74.7, 92.3, 100.3, 100.6): put(FX, whoosh(.7, 500, 3800, .4), t, .26)
for r in range(4):
    for c in (0, 1): put(FX, popfx(480 + 70 * r + 40 * c), 10.35 + r * .16 + c * .08, .20, -.4 + .8 * c)
for t, f in ((16.75, 560), (18.55, 500), (20.9, 760), (24.3, 480), (43.2, 480), (72.75, 560), (73.75, 660), (42.15, 700), (113.45, 520)): put(FX, popfx(f), t, .30, .2)
for t in (15.25, 23.0, 33.9, 94.35, 98.1, 116.04): put(FX, click(), t, .5)  # the pointer
for t in (26.72, 28.08, 44.62): put(FX, popfx(320, 1.5, .09), t, .30); put(FX, click(), t, .22)  # a finger
for a, b in ((18.95, 20.7), (73.9, 74.85)): [put(FX, click(), t, .05 + .02 * rng.random(), .3) for t in np.arange(a, b, .07)]  # writing
for a in (25.45, 27.0): [put(FX, click(), a + .7 * Ek, .05) for Ek in (.05, .16, .26, .36, .46, .58, .72, .9)]  # scrolling
for t, m in ((20.35, (81, 86)), (23.42, (78, 81, 86)), (28.45, (78, 81, 86, 90)), (32.0, (81,)), (32.35, (86,)), (45.98, (74, 78, 81, 86)), (79.95, (81, 86)), (75.2, (81, 86)), (98.34, (78, 83)), (103.45, (78, 81, 86)), (116.1, (81, 86))): put(FX, ding(*m, gap=.085, d=1.2), t, .32)
for t in (28.6, 45.98): put(FX, shimmer(1.7), t, .55); put(FX, popfx(980, 1.5, .08), t, .14)  # confetti
for i in range(9): put(FX, popfx(420 + 30 * i, 1.3, .07), 30.36 + i * .035, .09, -.5 + .12 * i)
put(FX, boom(), 31.5, .30); put(FX, popfx(210, 1.2, .16), 31.5, .5)  # the visit lands
# the call-out: a low warning, a shake, the block drops onto the short list
put(FX, ding(62, 61, gap=.2, d=1.0), 35.95, .34); put(FX, boom(), 35.95, .35)
for i in range(6): put(FX, popfx(150, 1.05, .06), 35.98 + i * .07, .30)
put(FX, whoosh(.75, 300, 2600, .5), 37.4, .34); put(FX, popfx(200, 1.2, .16), 38.14, .42)
for i, t in enumerate((38.55, 39.2, 41.0, 41.6, 42.1)): put(FX, ding([74, 76, 78, 81, 83][i], d=.8), t, .26, .4); put(FX, popfx(560 + 60 * i), t, .16, .4)
for i in range(5): put(FX, popfx(380 + 45 * i, 1.2, .08), 39.25 + i * .32, .16, -.3)
put(FX, popfx(210, 1.2, .16), 45.97, .5); put(FX, rise(1.0), 44.0, .22)
for i in range(8): put(FX, popfx(520 + 40 * i, 1.3, .07), 77.42 + i * .05, .12, -.5 + .1 * i)
for i in range(6): put(FX, popfx(440 + 30 * i, 1.3, .08), 77.65 + i * .09, .13, -.4)
put(FX, boom(), 92.0, .5)
for i in range(4): put(FX, popfx(520 + 60 * i, 1.3, .07), 94.44 + i * .07, .15, .3)
for t in (95.0, 97.4): put(FX, click(), t, .16)
for i in range(24): put(FX, click(), 101.25 + 2.1 * (i / 24) ** .9, .05 + .002 * i, -.3)  # the total counts up
for i in range(4): put(FX, popfx(420 + 80 * i), 101.65 + i * .22, .20, .4)
put(FX, rise(1.4), 106.6, .3); put(FX, boom(), 108.0, .7); put(FX, whoosh(.8, 500, 5200, .5), 110.2, .4)
for i in range(8): put(FX, popfx(460 + 50 * i), 111.42 + i * .07, .18, -.6 + .17 * i)
put(FX, shimmer(), 113.0, .7)
for t in (11.6, 17.2, 46.0, 93.5, 114.4): put(FX, whoosh(.9, 1800, 9000, .45), t, .09)  # light sweeps

# the visit: three rooms ticked off, then the photo
for i, t in enumerate((49.2, 49.65, 50.1)): put(FX, popfx(320, 1.5, .09), t, .30); put(FX, click(), t, .22); put(FX, ding((74, 78, 81)[i], d=.9), t + .04, .26, -.3)
put(FX, whoosh(.7, 500, 3800, .4), 48.0, .26); [put(FX, click(), 50.5 + .55 * k, .05) for k in (.1, .25, .4, .55, .75, .9)]; put(FX, popfx(700, 1.4, .1), 50.8, .30, -.3); put(FX, ding(86, d=1.0), 50.85, .2, -.3)
# Quality: one thing met, one missing; the photo flies over and lands
for t in (52.1, 56.2): put(FX, whoosh(.7, 500, 3800, .4), t, .26)
for i in range(4): put(FX, popfx(440 + 40 * i, 1.3, .08), 52.85 + i * .08, .13, .4)
put(FX, ding(81, d=1.0), 53.75, .26, .4); put(FX, ding(62, 61, gap=.16, d=.9), 54.15, .30, .4)
put(FX, popfx(320, 1.5, .09), 57.62, .30); put(FX, click(), 57.62, .24); put(FX, whoosh(.8, 400, 5200, .7), 57.66, .42)
put(FX, popfx(210, 1.2, .16), 58.42, .5); put(FX, ding(78, 81, 86, 90, gap=.085, d=1.2), 58.44, .32); put(FX, shimmer(1.7), 58.44, .55)
# Retention: five stars, a few words, and the plan
for t in (62.1, 67.85): put(FX, whoosh(.7, 500, 3800, .4), t, .28)
for t in (65.55, 67.42): put(FX, popfx(320, 1.5, .09), t, .30); put(FX, click(), t, .22)
for i, n in enumerate((78, 81, 83, 86, 90)): put(FX, ding(n, d=1.0), 65.68 + i * .08, .24, -.3 + .15 * i); put(FX, popfx(520 + 70 * i), 65.68 + i * .08, .16, -.3 + .15 * i)
put(FX, shimmer(1.7), 66.08, .5); [put(FX, click(), t, .05 + .02 * rng.random(), -.3) for t in np.arange(65.98, 67.0, .07)]; put(FX, ding(81, 86, gap=.085, d=1.2), 69.1, .30, .3)
# Marketing: the draft works down its list, the ads write themselves, and you approve
for t in (82.1, 84.85, 87.9): put(FX, whoosh(.8, 450, 4200, .45), t, .30)
for i in range(5): put(FX, popfx(520 + 60 * i), 83.2 + i * .36, .20, .3); put(FX, ding((74, 76, 78, 81, 83)[i], d=.8), 83.2 + i * .36, .20, .3)
put(FX, ding(81, 86, gap=.085, d=1.0), 84.75, .26, .4); [put(FX, click(), t, .05 + .02 * rng.random(), .3) for t in np.arange(85.35, 87.75, .06)]
put(FX, click(), 89.6, .5); put(FX, ding(78, 81, 86, 90, gap=.085, d=1.2), 89.7, .32); put(FX, shimmer(1.7), 89.7, .5)

# ---- voice, space and glue
vo = voice(VO); hall, room = ir(2.6, 5200), ir(.7, 6000); duck = pump([t for t in beats if not TENSE(t)])
music = (P * .62 + wet(P, hall) * .30) * duck + B * (.35 + .65 * duck) * .62 + K * .60 + H * .62 + wet(H, room) * .10 + A * .95 + delay(A, .375) * .6 + wet(A, hall) * .34 + V + delay(V, .375) * .5 + wet(V, hall) * .6
speech = talking(vo); music *= (1 - .52 * np.clip(speech * 1.25, 0, 1))[:, None]
fx = (FX * .55 + wet(FX, hall) * .16) * (1 - .30 * np.clip(speech * 1.2, 0, 1))[:, None]
v2 = np.stack([vo, vo], 1); mix = music * .45 + fx * .80 + v2 * 1.75 + wet(v2, room) * .07
mix = filt(mix, 28, "high") * curve([(0, 1), (118.2, 1), (END, 0)])[:, None]; master(mix)
for a, b in ((0, 8), (8, 16), (16, 34), (34, 45), (45, 52), (52, 62), (62, 72), (72, 82), (82, 92), (92, 100), (100, 108), (108, 120)):
    q = slice(int(a * SR), int(b * SR)); db = lambda x: round(20 * np.log10(np.sqrt(np.mean(x[q] ** 2)) + 1e-9), 1); print(f"{a:>2}-{b:<2} music {db(music*.45)}  fx {db(fx*.80)}  voice {db(v2*1.75)}")
