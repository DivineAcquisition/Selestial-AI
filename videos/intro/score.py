"""Music, sound effects and mix for the intro film. Everything is synthesised here; only audio/voice is read.

  pip install numpy scipy soundfile && python score.py
Writes audio/mix.wav (48 kHz stereo). 120 BPM, D major, a bar is 2 s, so every cut in film.js is on the grid.
"""
import os, sys; sys.path.append(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
from sound import *; import sound
N = sound.start(62)

# ---- harmony: D  A/C#  Bm7  Gmaj9, one bar each
CH = [([50, 57, 62, 66, 69], 38), ([49, 57, 61, 64, 69], 37), ([47, 57, 62, 66, 69], 35), ([43, 55, 59, 62, 69], 31)]
bar = lambda t: CH[int((t - 8) // 2) % 4]
P, K, B, A, H, V = bus(), bus(), bus(), bus(), bus(), bus()
# 0-8: a low, unresolved B minor with a clock-like pluck that thickens
for i, c in enumerate(([47, 54, 59, 62], [43, 55, 59, 62], [45, 57, 61, 64], [45, 57, 62, 64])): put(P, filt(pad(c, 2.5), 700 + 330 * i), i * 2, .55 + .1 * i)
for i in range(int(7.5 / .25)):
    t = i * .25
    if t < 5.5 and i % 2: continue
    put(A, pluck([71, 74, 78, 74][i % 4] - (0 if t > 4 else 12), .5, .5 + t / 8), t, .10 + .018 * t, .5 * (-1) ** i)
for t in np.arange(8, 56, 2.0):
    c, r = bar(t); lift = t >= 48; brk = 42 <= t < 48
    p = pad(c + ([c[2] + 12] if lift else []), 2.45); put(P, filt(p, 1050 if brk else 2900 if lift else 2100), t, .78 if not brk else .7)
    if t < 12: put(B, bass(r, 1.9), t, .42); 
    elif brk: put(B, bass(r, 1.95), t, .36)
    else:
        for o, d in ((0, .42), (.75, .2), (1.0, .4), (1.5, .2), (1.75, .2)): put(B, bass(r + (12 if o in (.75, 1.75) else 0), d), t + o, .5)
    arp = [c[2], c[3], c[4], c[3] + 12, c[2] + 12, c[4], c[3], c[4]]
    for i, m in enumerate(arp):
        if brk and i % 2: continue
        put(A, pluck(m + 12, .8, 1.0 if lift else .7), t + i * .25, (.20 if t >= 18 else .15) * (1 if i % 4 == 0 else .72), .55 * np.sin(i * 2.1))
for t in np.arange(12, 56, .5):
    if 42 <= t < 48 or 33.5 <= t < 34: continue
    put(K, kick(), t, .82)
    put(H, hat(.045), t + .25, .22, .15)
    if t >= 18 and int(round(t * 2)) % 2: put(H, clap(), t, .30)
    if t >= 18: [put(H, shaker(), t + k * .125, .10 if k % 2 else .15, -.35) for k in range(4)]
for t in np.arange(42.5, 47.5, 1.0): put(H, filt(clap(), 1500, "high"), t, .16, .3)
for i in range(12): put(H, clap(), 47 + i / 12, .05 + .02 * i)
# a small tune over the last lift
for t, m in ((48, 81), (48.75, 78), (49.5, 76), (50, 78), (51, 74), (52, 81), (52.75, 83), (53.5, 81), (54, 78), (55, 76)): put(V, bell(m, 1.8), t, .13, .2)
for t, m in ((12, 74), (13, 78), (14, 81), (16, 78), (17, 76)): put(V, bell(m), t, .09, -.25)
# 56-62: home
for t, c, r, d in ((56, CH[0][0] + [74], 38, 2.6), (58, CH[3][0] + [71], 31, 2.4), (60, [50, 57, 62, 66, 69, 74], 26, 2.0)): put(P, filt(pad(c, d), 2700), t, .85); put(B, bass(r + 12 if r < 30 else r, d - .5), t, .42)
for i in range(16): c = (CH[0] if i < 8 else CH[3])[0]; put(A, pluck(c[2 + i % 3] + 12, .9, .8), 56 + i * .25, .16 * (1 - i / 26), .5 * (-1) ** i)
for i in (0, 1, 2, 3): put(K, kick(), 56 + i * .5, .75)
for i, m in enumerate((62, 69, 74, 78, 81, 86)): put(V, bell(m, 2.0), 60 + i * .055, .12, -.5 + i * .2)

# ---- sound effects, timed to film.js
FX = bus()
for t, m in ((.78, (78, 83)), (2.33, (81, 86)), (3.93, (76, 81))): put(FX, ding(*m), t, .30)
for i in range(7): put(FX, ding(int(rng.choice([78, 81, 83, 86])), d=.4), 5.5 + i * .125, .17, -.7 + .23 * i); put(FX, popfx(700 + 60 * i), 5.5 + i * .125, .14, -.7 + .23 * i)
put(FX, rise(2.3), 5.62, .42); put(FX, whoosh(.85, 250, 4200, .8), 7.1, .75)
put(FX, boom(), 7.95, .55); put(FX, whoosh(.62, 700, 8000, .85), 8.05, .55); put(FX, boom(), 8.62, .85); put(FX, shimmer(), 8.62, 1.0); put(FX, whoosh(.8, 500, 3500, .4), 8.9, .28)
for i in range(4): put(FX, popfx(520 + 90 * i), 10.36 + i * .125, .30, -.45 + .3 * i)
for t, g in ((11.85, .6), (17.8, .6), (25.7, .6), (33.75, .6), (37.7, .5), (41.75, .65), (47.75, .6), (51.7, .5), (55.7, .7)): put(FX, whoosh(1.0, 260, 4600, .42), t, g)
for t in (14.28, 14.82, 15.42, 16.15): put(FX, popfx(420, 1.35, .14), t, .20)
for t, f in ((18.75, 560), (20.65, 660), (21.15, 760), (22.5, 560), (28.85, 560), (31.35, 600), (38.75, 560), (40.1, 660), (40.95, 500), (45.0, 480), (26.9, 480), (28.45, 700)): put(FX, popfx(f), t, .30, .2)
for i in range(6): put(FX, click(), 19.86 + i * .12, .05); put(FX, click(), 39.25 + i * .12, .05)
for i in range(3): put(FX, popfx(880 + 120 * i, 1.2, .07), 20.1 + i * .14, .16, .4)
for t in (22.62, 30.42, 46.02): put(FX, click(), t, .5)
for t in (43.02, 43.52, 44.02): put(FX, click(), t + .2, .26); put(FX, popfx(360, 1.3), t + .18, .16)
for t, m in ((23.95, (81, 86)), (30.97, (78, 81, 86)), (46.12, (78, 81, 86))): put(FX, ding(*m, gap=.09, d=1.3), t, .34)
for i in range(4): put(FX, ding([74, 78, 81, 86][i], d=.7), 49.0 + i * .5, .26, -.3 + .2 * i); put(FX, popfx(560 + 70 * i), 53 + i * .25, .24)
for i in range(4): put(FX, popfx(640 + 60 * i), (35.1, 35.35, 35.6, 35.85)[i], .16)
put(FX, ding(81, 86), 36.15, .20); put(FX, ding(81, 88), 36.55, .20); put(FX, ding(78, 83), 53.92, .26)
put(FX, rise(1.0), 47, .2); put(FX, rise(1.4), 54.6, .28); put(FX, boom(), 56.0, .7); put(FX, shimmer(), 57.0, .7); put(FX, popfx(520), 59.0, .3)

for t in (24.02, 31.02, 36.2, 46.18): put(FX, shimmer(1.5), t, .5); put(FX, popfx(980, 1.5, .08), t, .14)  # confetti
for t in (24.0, 31.05, 51.0, 54.05, 60.0): put(FX, whoosh(.9, 1800, 9000, .45), t, .10)  # light sweeps
for t in (26.6, 34.5, 38.4): put(FX, popfx(700, 1.25, .08), t, .14, -.3)  # the team ring moves on

# ---- voice
VO = {"s1a": .85, "s1b": 2.4, "s1c": 4.0, "s1d": 5.72, "s2": 8.5, "s3a": 12.55, "s3b": 14.3, "s4": 18.75, "s5a": 26.4, "s5b": 30.38, "s6a": 34.5, "s6b": 38.3, "s7a": 42.45, "s7b": 43.95, "s8a": 48.4, "s8b": 52.3, "s9": 57.2}
vo = voice(VO)

# ---- space and glue
hall, room = ir(2.6, 5200), ir(.7, 6000)
duck = pump([t for t in [*np.arange(12, 42, .5), *np.arange(48, 58, .5)] if not 33.5 <= t < 34])
music = (P * .62 + wet(P, hall) * .30) * duck + B * (.35 + .65 * duck) * .62 + K * .60 + H * .62 + wet(H, room) * .10 + A * .95 + delay(A, .375) * .6 + wet(A, hall) * .34 + V + delay(V, .375) * .5 + wet(V, hall) * .6
speech = talking(vo)
music *= (1 - .50 * np.clip(speech * 1.25, 0, 1))[:, None]
fx = FX * .55 + wet(FX, hall) * .16
fx *= (1 - .25 * np.clip(speech * 1.2, 0, 1))[:, None]
v2 = np.stack([vo, vo], 1); mix = music * .47 + fx * .85 + v2 * 1.75 + wet(v2, room) * .07
mix = filt(mix, 28, "high"); mix *= curve([(0, 1), (60.6, 1), (62, 0)])[:, None]
master(mix)
for a, b in ((0, 8), (8, 12), (12, 18), (18, 42), (42, 48), (48, 56), (56, 62)):
    q = slice(int(a * SR), int(b * SR)); db = lambda x: round(20 * np.log10(np.sqrt(np.mean(x[q] ** 2)) + 1e-9), 1); print(f"{a:>2}-{b:<2} music {db(music*.47)}  fx {db(fx*.85)}  voice {db(v2*1.75)}")
