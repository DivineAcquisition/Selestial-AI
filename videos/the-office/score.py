"""Music, sound effects and mix for "The office", on the instruments in ../sound.py. Everything is synthesised; only audio/voice is read.

  pip install numpy scipy soundfile && python score.py
Writes audio/mix.wav (48 kHz stereo, -14 LUFS). 120 BPM, a bar is 2 s: a jumble in B minor that is pulled into one note, then D major.
"""
import os, sys; sys.path.append(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
from sound import *; import sound
END = 60; N = sound.start(END)
VO = {"1a": .35, "1b": 2.0, "2a": 6.6, "2b": 8.95, "3a": 12.25, "3b": 13.95, "4a": 18.7, "4b": 21.5, "5a": 25.0, "5b": 26.3, "6a": 31.4, "6b": 33.85, "7a": 37.6, "7b": 40.1, "8a": 43.2, "9a": 47.85, "9b": 49.6, "9c": 55.4}
HIT = 8.1
D, AC, BM, GM, EM, AS = ([50, 57, 62, 66, 69], 38), ([49, 57, 61, 64, 69], 37), ([47, 57, 62, 66, 69], 35), ([43, 55, 59, 62, 69], 31), ([52, 55, 59, 62, 66], 40), ([45, 57, 62, 64, 69], 33)
P, K, B, A, H, V = bus(), bus(), bus(), bus(), bus(), bus()
SONG = [(0, BM, 2), (2, EM, 2.35), (6.0, GM, 2.1), (8.1, D, 1.8), (9.9, AC, 1.6), (11.5, GM, 2), (13.5, D, 2), (15.5, AC, 2), (17.5, BM, 2), (19.5, GM, 2), (21.5, D, 2.2), (23.7, AC, 1.8), (25.5, GM, 2), (27.5, BM, 1), (28.5, D, 1.6), (30.1, EM, 1.9), (32, GM, 2), (34, D, 2), (36, AS, 1.2), (37.2, EM, 2.4), (39.6, BM, 3.35), (43, GM, 1.6), (44.6, AC, 1.4), (46, AS, 1.75), (47.75, D, 2), (49.75, BM, 1.5), (51.25, GM, 1.3), (52.55, AS, 1.0), (53.6, D, 2.4), (56, GM, 2), (58, D, 2)]
low = lambda t: t < 8 or 37.2 <= t < 43
for t, (c, root), d in SONG:
    q, big = low(t), HIT <= t < 11.5 or 47.5 <= t < 52.5 or t >= 53.5
    put(P, filt(pad(c + ([c[2] + 12] if big else []), d + .45), 900 if t < 5 else 1300 if q else 3000 if big else 2200), t, .74 if q else .84)
    if q: put(B, bass(root, d - .1), t, .34)
    else:
        for k in np.arange(0, d, 2.0):
            for o, w in ((0, .42), (.75, .2), (1.0, .4), (1.5, .2), (1.75, .2)):
                if o < d - k: put(B, bass(root + (12 if o in (.75, 1.75) and root < 36 else 0), w), t + k + o, .48)
    run = [c[1], c[3], c[4], c[2] + 12, c[3] + 12, c[2] + 12, c[4], c[3]]
    for i in range(int(round(d * 4))):
        if q and t > 5 and i % 2: continue
        put(A, pluck(run[i % 8] + 12 + (int(rng.choice([0, 1, -1])) if t < 4 else 0), .8, 1.0 if big else .75), t + i * .25, (.11 + .02 * t if t < 4.4 else .13 if q else .21) * (1 if i % 4 == 0 else .72), .55 * np.sin(i * 2.1))
beats = [t for t in np.arange(8.1, 58, .5) if not (37 <= t < 43.05 or 52.3 <= t < 53.55)]; beats = [round(t * 2) / 2 if t > 9.9 else t for t in beats]
for t in beats:
    put(K, kick(), t, .86); put(H, hat(.045), t + .25, .22, .15); [put(H, shaker(), t + k * .125, .09 if k % 2 else .14, -.35) for k in range(4)]
    if int(np.floor(t * 2 + .01)) % 2: put(H, clap(), t, .28)
for t in np.arange(37.5, 43, 1): put(H, filt(clap(), 1500, "high"), t, .13, .3)
for a in (11.0, 23.2, 36.6, 42.6, 47.2, 53.1): [put(H, clap(), a + i / 12, .05 + .026 * i) for i in range(6)]
for t, m in ((8.1, 74), (8.55, 78), (9.0, 81), (9.45, 86), (10.25, 90), (15.75, 86), (16.5, 81), (17.5, 78), (21.6, 86), (22.4, 83), (28.4, 86), (29.2, 81), (35, 86), (35.75, 81), (43, 81), (44, 83), (47.75, 81), (48.5, 78), (49.6, 83), (50.4, 86), (51.25, 81), (53.6, 86), (54.4, 90), (55.4, 86), (56.4, 83)): put(V, bell(m, 2.0), t, .13, .22 * np.sin(t * 2))
for i, m in enumerate((62, 69, 74, 78, 81, 86)): put(V, bell(m, 2.0), 58 + i * .055, .12, -.5 + i * .2)

# ---- sound effects, timed to film.js
FX = bus()
def air(d): n = whoosh(d, 500, 2600, .6); return n + filt(rng.standard_normal((len(n), 2)), [220, 700], "band") * np.hanning(len(n))[:, None] * .5  # through the glass
def done(t, p=0, big=False): put(FX, ding(*((78, 81, 86, 90) if big else (81, 86)), gap=.08, d=1.3 if big else .9), t, .34 if big else .25, p); put(FX, popfx(980, 1.5, .08), t, .12, p); big and put(FX, shimmer(1.6), t + .04, .55)
def thud(g=1): t = T(.5); return g * (np.sin(2 * np.pi * (58 * t + 2.6 * (1 - np.exp(-28 * t)))) * np.exp(-t * 9) + .35 * filt(rng.standard_normal(len(t)), 1400) * np.exp(-t * 26))
# messages, faster and faster, then every one of them pulled into a point
for i, t in enumerate((0.05, .2, .5, .9, 1.3, 1.65, 2.0, 2.3, 2.55, 2.8, 3.05, 3.3, 3.6, 3.85)): p = float(rng.uniform(-.8, .8)); put(FX, popfx(430 + 60 * (i * 5 % 7), 1.4, .1), t + .4, .30, p); put(FX, ding(int(rng.choice([74, 76, 78, 81, 83])), int(rng.choice([79, 82, 85])), d=.5), t + .42, .15, p); put(FX, thud(.5), t + .42, .16, p)
put(FX, popfx(880, .5, .3), 4.36, .3); put(FX, rise(1.25), 4.75, .62); put(FX, whoosh(1.35, 220, 6800, .93), 4.7, .75)
put(FX, boom(), 6.0, .9); put(FX, shimmer(2.2), 6.0, .9); [put(FX, bell(m, 2.2), 6.05 + i * .11, .13, -.4 + .2 * i) for i, m in enumerate((74, 78, 81, 86, 90))]; put(FX, whoosh(.7, 900, 7000, .4), 6.95, .24)
put(FX, whoosh(.45, 300, 6500, .92), 7.68, .55)
for i in range(4): t = HIT + .45 * i; put(FX, thud(1.2), t, .62 - .04 * i); put(FX, popfx(200 + 70 * i, 1.5, .18), t + .03, .36); put(FX, ding(74 + [0, 4, 7, 12][i], d=1.0), t + .3, .24, -.3 + .2 * i)
put(FX, boom(), HIT, .8); put(FX, shimmer(2), HIT + 1.7, .7); put(FX, whoosh(.9, 400, 2600, .5), 10.0, .2)
for t, d in ((11.2, 1.35), (17.35, 1.25), (23.75, 1.2), (30.1, 1.25), (37.0, 2.55), (44.6, 3.0), (47.3, 1.1), (48.6, 1.1), (49.9, 1.1), (51, 1.1)): put(FX, air(d), t, .34, .35)
for t in (12.55, 18.6, 24.95, 31.35): put(FX, popfx(300, 1.6, .16), t, .5, .3); put(FX, ding(74, 78, d=.6), t + .05, .18, .2)
for t in (11.15, 17.3, 23.65, 30.0, 45.7): put(FX, whoosh(1.4, 200, 3800, .5), t, .34)
for i in range(3): put(FX, popfx(620 + 90 * i, 1.3, .07), 14.05 + i * .24, .22); put(FX, popfx(560 + 70 * i), 19.12 + i * .16, .2, -.3 + .3 * i); put(FX, ding(78 + 4 * i, d=.7), 26.52 + i * .36, .24, -.3)
[put(FX, click(), t, .16, .3) for t in np.arange(14.7, 15.6, .09)]; done(15.77, 0, True); done(21.55, 0, True); put(FX, filt(purr_ := np.sin(2 * np.pi * np.cumsum(np.linspace(52, 84, int(1.9 * SR))) / SR) * env(int(1.9 * SR), .3, .6), 500), 20.9, .10, .1)
[put(FX, click(), 24.95 + i * .22, .3, .3) for i in range(5)]; done(28.45, 0, True)
put(FX, whoosh(.6, 500, 3400, .55), 33.7, .26); put(FX, popfx(210, 1.2, .16), 34.45, .5); done(35.1, 0, True)
put(FX, popfx(300, 1.6, .16), 39.55, .5, -.3); put(FX, ding(74, 71, gap=.13, d=1.2), 39.75, .32); put(FX, click(), 42.95, .7); done(43.0, 0, True); put(FX, whoosh(.4, 500, 4000, .7), 44.2, .3)
put(FX, whoosh(1.2, 240, 7000, .9), 52.6, .8); put(FX, boom(), 53.6, .9); put(FX, shimmer(2.6), 53.65, .9); put(FX, popfx(520), 55.35, .28)
for i in range(4): put(FX, popfx(420 + 60 * i, 1.35, .14), 55.65 + i * .1, .17, -.45 + .3 * i)

vo = voice(VO); hall, room = ir(2.6, 5200), ir(.7, 6000); duck = pump(beats)
music = (P * .62 + wet(P, hall) * .30) * duck + B * (.35 + .65 * duck) * .62 + K * .60 + H * .62 + wet(H, room) * .10 + A * .95 + delay(A, .375) * .6 + wet(A, hall) * .34 + V + delay(V, .375) * .5 + wet(V, hall) * .6
speech = talking(vo); music *= curve([(0, 1), (4.3, 1), (4.42, .25), (5.9, .25), (6.0, 1), (END, 1)])[:, None] * (1 - .52 * np.clip(speech * 1.25, 0, 1))[:, None]  # the music stops when the messages do
fx = (FX * .55 + wet(FX, hall) * .17) * (1 - .45 * np.clip(speech * 1.2, 0, 1))[:, None]
v2 = np.stack([vo, vo], 1); rest = music * .46 + fx * .85; mix = rest + v2 * 1.75 + wet(v2, room) * .07
master(filt(mix, 28, "high") * curve([(0, 1), (59.1, 1), (END, 0)])[:, None])
db = lambda x, q: 20 * np.log10(np.sqrt(np.mean(x[q] ** 2)) + 1e-9)
print("voice over the rest, dB:", {k: round(float(db(v2 * 1.75, q := slice(int(t * SR), int((t + sf.info(f"audio/voice/{k}.wav").duration) * SR))) - db(rest, q)), 1) for k, t in VO.items()})
