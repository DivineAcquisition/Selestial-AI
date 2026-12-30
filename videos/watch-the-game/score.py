"""Music, sound effects and mix for "Watch the game", on the instruments in ../sound.py. Everything is synthesised, the crowd too;
only audio/voice is read.

  pip install numpy scipy soundfile && python score.py
Writes audio/mix.wav (48 kHz stereo, -14 LUFS). 120 BPM, D major, a bar is 2 s, so every cut in film.js is on the grid.
"""
import os, sys; sys.path.append(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
from sound import *; import sound
END = 30; N = sound.start(END)
VO = {"1a": .35, "1b": 3.04, "2a": 4.3, "2b": 7.5, "2c": 9.9, "2d": 11.9, "3a": 14.45, "4a": 18.45, "4b": 20.95, "5a": 24.5, "5b": 26.55}
NET = 20.5

# ---- harmony: (start, chord, bass note, length)
D, AC, BM, GM = ([50, 57, 62, 66, 69], 38), ([49, 57, 61, 64, 69], 37), ([47, 57, 62, 66, 69], 35), ([43, 55, 59, 62, 69], 31)
P, K, B, A, H, V = bus(), bus(), bus(), bus(), bus(), bus()
put(P, filt(pad([47, 54, 59, 62], 2.6), 900), 0, .62)  # 0-3: low and unresolved, a ticking pluck, then half a second of nothing
for i in range(10): t = i * .25; put(A, pluck([71, 74, 78, 74][i % 4] - (12 if i % 2 else 0), .5, .6 + t / 5), t, .13 + .03 * t, .5 * (-1) ** i)
BARS = [(3, D, 1), (4, GM, 2), (6, D, 2), (8, AC, 2), (10, BM, 2), (12, GM, 2), (14, BM, 2), (16, GM, 2), (18, BM, 1), (19, AC, 1.4), (20.5, D, 1.5), (22, GM, 1), (23, AC, 1)]
for t, (c, r), d in BARS:
    big, brk, wait = 20.5 <= t < 24, 14 <= t < 18, 18 <= t < 20.5
    put(P, filt(pad(c + ([c[2] + 12] if big else []), d + .45), 1050 if brk else 1500 if wait else 3300 if big else 2900 if t < 6 else 2100), t, .92 if big else .74)
    for k in np.arange(0, d, 2.0):
        for o, q in (((0, .95), (1, .9)) if brk else ((0, .2), (.25, .2), (.5, .2), (.75, .2), (1, .2), (1.25, .15)) if wait else ((0, .42), (.75, .2), (1.0, .4), (1.5, .2), (1.75, .2))):
            if o < d: put(B, bass(r + (12 if o in (.75, 1.75) and not wait else 0), q), t + k + o, .36 if brk else .44 if wait else .54 if big else .5)
    arp = [c[2], c[3], c[4], c[3] + 12, c[2] + 12, c[4], c[3], c[4]]
    for i in range(int(d * 4)):
        if (brk or wait) and i % 2: continue
        put(A, pluck(arp[i % 8] + 12, .8, 1.0 if big or t < 6 else .7), t + i * .25, (.24 if big else .20) * (1 if i % 4 == 0 else .72), .55 * np.sin(i * 2.1))
beats = [t for t in np.arange(3, 24, .5) if not (14 <= t < 18 or 18 <= t < 20.5)]
for t in beats:
    put(K, kick(), t, 1.0 if t in (3, 20.5) else .86); put(H, hat(.045), t + .25, .22, .15)
    if int(round(t * 2)) % 2 == (1 if t < 20 else 0): put(H, clap(), t, .30)
    [put(H, shaker(), t + k * .125, .10 if k % 2 else .15, -.35) for k in range(4)]
for t in (14.5, 15.5, 16.5): put(H, filt(clap(), 1500, "high"), t, .16, .3)
for i in range(16): put(H, clap(), 19.0 + i / 12, .03 + .016 * i)  # the run-up, cut off as the ball leaves the boot
for t in (18, 18.5, 19, 19.5): put(K, kick(), t, .5); put(K, kick(), t + .17, .26)  # a heartbeat
for t, m in ((3, 74), (3.5, 78), (4, 81), (5, 78), (20.5, 86), (21, 81), (21.5, 83), (22, 86), (22.5, 83), (23, 81), (23.5, 78)): put(V, bell(m, 1.8), t, .14, .2 if t > 10 else -.2)
for t, c, r, d in ((24, D[0] + [74], 38, 2.6), (26, GM[0] + [71], 31, 2.4), (28, [50, 57, 62, 66, 69, 74], 26, 2.0)): put(P, filt(pad(c, d), 2700), t, .85); put(B, bass(r + 12 if r < 30 else r, d - .5), t, .42)
for i in range(16): c = (D if i < 8 else GM)[0]; put(A, pluck(c[2 + i % 3] + 12, .9, .8), 24 + i * .25, .16 * (1 - i / 26), .5 * (-1) ** i)
for i in range(4): put(K, kick(), 24 + i * .5, .75)
for i, m in enumerate((62, 69, 74, 78, 81, 86)): put(V, bell(m, 2.0), 28 + i * .055, .12, -.5 + i * .2)

# ---- the touchline: many voices, each a buzz through two vowel resonances, and breath
C = bus()
def shout(f, d, bend=.12, vowel=(720, 1150)):
    t = T(d); k = t / d; ph = 2 * np.pi * np.cumsum(f * (1 + bend * np.sin(np.pi * k) + .012 * np.sin(2 * np.pi * 5.6 * t + rng.random() * 6))) / SR
    s = sum(np.sin(n * ph) / n for n in range(1, 13)) + .5 * rng.standard_normal(len(t)); return (filt(s, [vowel[0] * .8, vowel[0] * 1.25], "band", 1) + .8 * filt(s, [vowel[1] * .85, vowel[1] * 1.2], "band", 1)) * env(len(t), .05, d * .55)
murmur = filt(rng.standard_normal((N, 2)), [260, 1300], "band", 1) * curve([(0, .5), (2.6, .5), (3.3, .9), (5.7, .8), (6.4, .16), (17.6, .13), (18.3, .75), (19.9, 1.05), (20.45, .5), (20.6, 1), (24, .4), (24.8, 0), (END, 0)])[:, None]
for i in range(46): put(C, shout(rng.uniform(170, 420), rng.uniform(.3, .7), .1, (rng.uniform(420, 760), rng.uniform(950, 1700))), rng.uniform(0, 5.6) if i % 2 else rng.uniform(17.9, 19.8), rng.uniform(.03, .08), rng.uniform(-.9, .9))
for i in range(70): t0 = NET + .04 + abs(rng.normal(0, .16)); put(C, shout(rng.uniform(210, 560), rng.uniform(1.3, 2.9), rng.uniform(.1, .28), (rng.uniform(640, 860), rng.uniform(1050, 1450))), t0, rng.uniform(.024, .055), rng.uniform(-1, 1))
for i in range(260): t0 = NET + .35 + rng.random() * 3.0; put(C, filt(clap()[:int(.09 * SR)], rng.uniform(900, 1900), "high"), t0, .045 * (1 - (t0 - NET) / 4.2) * rng.uniform(.5, 1), rng.uniform(-1, 1))
C += murmur * .10

# ---- sound effects, timed to film.js
FX = bus()
def boot(g=1): t = T(.16); return g * (np.sin(2 * np.pi * (70 * t + 2.2 * (1 - np.exp(-60 * t)))) * np.exp(-t * 30) + .5 * filt(rng.standard_normal(len(t)), [500, 3200], "band") * np.exp(-t * 90))
def net(): t = T(.7); return filt(rng.standard_normal(len(t)), [1600, 7800], "band") * np.exp(-t * 7) * (1 - np.exp(-t * 120)) * (.75 + .25 * np.sin(2 * np.pi * 34 * t))
for t in np.arange(.1, 5.7, .44): put(FX, boot(), t, .11 if t < 3 else .17, .15)   # the ball at her feet
for t in np.arange(6.5, 17.2, .6): put(FX, filt(boot(), 700), t, .05, .15)
for t in np.arange(18.1, 19.6, .44): put(FX, boot(), t, .17, .15)
put(FX, popfx(520), .3, .34); put(FX, ding(74, 71, gap=.12, d=.9), .34, .26)
for i in range(3): put(FX, popfx(520 + 90 * i, 1.2, .07), .64 + i * .14, .18, -.2)
put(FX, rise(1.0), 1.95, .20); put(FX, boom(), 3.0, .62); put(FX, whoosh(.7, 300, 6500, .4), 2.6, .62); put(FX, shimmer(1.6), 3.05, .4)
put(FX, popfx(520), 4.3, .34, -.3); put(FX, ding(78, 81, 86, gap=.08, d=1.1), 4.4, .26, -.2)
for t, g in ((5.72, .6), (13.68, .6), (17.7, .55), (23.68, .7)): put(FX, whoosh(1.0, 260, 4600, .42), t, g)
put(FX, popfx(560), 7.3, .30, .2); put(FX, whoosh(.5, 500, 4200, .4), 7.2, .2)
for i in range(3): put(FX, popfx(620 + 120 * i, 1.3, .08), 8.8 + i * .24, .22)
put(FX, ding(78, 83, d=.9), 9.6, .26); put(FX, whoosh(.5, 500, 4200, .4), 9.5, .26)
for i in range(3): put(FX, popfx(760 + 110 * i, 1.4, .08), 10.1 + i * .24, .24, -.3)
put(FX, whoosh(.5, 400, 3000, .4), 11.15, .22); put(FX, popfx(700), 11.45, .26); put(FX, click(), 12.05, .5)
put(FX, ding(78, 81, 86, gap=.09, d=1.3), 12.9, .34); put(FX, shimmer(1.5), 12.95, .5); put(FX, popfx(980, 1.5, .08), 12.87, .14)
for i in range(3): put(FX, popfx(520 + 60 * i, 1.3, .08), 14.8 + i * .16, .22, -.2)
put(FX, ding(74, 71, gap=.13, d=1.1), 15.85, .22)
put(FX, rise(1.9), 18.0, .30); put(FX, boot(1.4), 19.88, .75); put(FX, whoosh(.6, 700, 7000, .8), 19.9, .5)
put(FX, net(), NET, .55, .25); put(FX, boom(), NET, .8); put(FX, shimmer(2.6), NET + .05, .8); put(FX, popfx(980, 1.5, .08), NET, .2); put(FX, whoosh(.9, 900, 8000, .2), NET, .3)
put(FX, whoosh(.5, 500, 4200, .4), 21.6, .24); put(FX, ding(78, 81, 86, gap=.08, d=1.4), 22.18, .34)
put(FX, boom(), 24.0, .7); put(FX, shimmer(), 24.9, .6); put(FX, popfx(520), 26.6, .3)
for i in range(4): put(FX, popfx(420 + 70 * i, 1.35, .14), 24.75 + i * .1, .16, -.45 + .3 * i)
for t in (4.55, 10.85, 13.0, 16.2, 22.3, 27.6): put(FX, whoosh(.9, 1800, 9000, .45), t, .10)  # light sweeps

# ---- voice, space and glue
vo = voice(VO); hall, room = ir(2.6, 5200), ir(.7, 6000); duck = pump([t for t in beats] + [24, 24.5, 25, 25.5])
music = (P * .62 + wet(P, hall) * .30) * duck + B * (.35 + .65 * duck) * .62 + K * .60 + H * .62 + wet(H, room) * .10 + A * .95 + delay(A, .375) * .6 + wet(A, hall) * .34 + V + delay(V, .375) * .5 + wet(V, hall) * .6
hush = curve([(0, 1), (19.86, 1), (19.95, .3), (20.46, .22), (20.5, 1), (END, 1)])[:, None]  # the music holds its breath while the ball is in the air
speech = talking(vo); music *= hush * (1 - .50 * np.clip(speech * 1.25, 0, 1))[:, None]
people = (C * .9 + wet(C, room) * .35 + wet(C, hall) * .18) * (1 - .42 * np.clip(speech * 1.2, 0, 1))[:, None]
fx = (FX * .55 + wet(FX, hall) * .16) * (1 - .40 * np.clip(speech * 1.2, 0, 1))[:, None]
v2 = np.stack([vo, vo], 1); rest = (music * .47 + fx * .85 + people * .9) * curve([(0, 1), (20.86, 1), (20.98, .6), (21.95, .6), (22.12, 1), (END, 1)])[:, None]  # room for "You saw the goal"
mix = rest + v2 * 1.75 + wet(v2, room) * .07
mix = filt(mix, 28, "high") * curve([(0, 1), (29.3, 1), (END, 0)])[:, None]; master(mix)
db = lambda x, q: round(20 * np.log10(np.sqrt(np.mean(x[q] ** 2)) + 1e-9), 1)
for k, t in VO.items(): q = slice(int(t * SR), int((t + sf.info(f"audio/voice/{k}.wav").duration) * SR)); print(k, "voice over the rest", round(db(v2 * 1.75, q) - db(rest, q), 1), "dB")
for a, b in ((0, 3), (3, 6), (6, 14), (14, 18), (18, 20.5), (20.5, 22), (22, 24), (24, 30)): q = slice(int(a * SR), int(b * SR)); print(f"{a}-{b}: music {db(music * .47, q)}  fx {db(fx * .85, q)}  crowd {db(people * .9, q)}")
