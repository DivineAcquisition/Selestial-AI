"""Music, sound effects and mix for "One text", on the instruments in ../sound.py. Everything is synthesised; only audio/voice is read.

  pip install numpy scipy soundfile && python score.py
Writes audio/mix.wav (48 kHz stereo, -14 LUFS). 120 BPM, D major, a bar is 2 s.
"""
import os, sys; sys.path.append(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
from sound import *; import sound
END = 60; N = sound.start(END)
VO = {"1a": .35, "1b": 2.5, "2a": 6.0, "2b": 10.1, "3a": 16.15, "3b": 13.85, "4a": 21.3, "4b": 23.5, "5a": 28.9, "5b": 31.0, "6a": 35.4, "6b": 39.1, "7a": 43.35, "7b": 45.4, "7c": 47.85, "8a": 50.85, "8b": 53.0, "9a": 55.3, "9b": 57.75}

D, AC, BM, GM, EM, AS = ([50, 57, 62, 66, 69], 38), ([49, 57, 61, 64, 69], 37), ([47, 57, 62, 66, 69], 35), ([43, 55, 59, 62, 69], 31), ([52, 55, 59, 62, 66], 40), ([45, 57, 62, 64, 69], 33)
P, K, B, A, H, V = bus(), bus(), bus(), bus(), bus(), bus()
SONG = [(0, BM, 2), (2, GM, 2), (4, AS, 1.5), (5.5, D, 2), (7.5, AC, 2), (9.5, BM, 2), (11.5, GM, 2), (13.5, EM, 2), (15.5, AS, 2), (17.5, BM, 1.75), (19.25, D, 1.75), (21, GM, 2), (23, D, 2), (25, AS, .85), (25.85, D, 2.65), (28.5, EM, 2), (30.5, BM, 2), (32.5, GM, 2.5), (35, BM, 2), (37, GM, 2), (39, EM, 1.7), (40.7, D, 2.3), (43, GM, 2), (45, D, 2), (47, AS, 1.3), (48.3, D, 2.2), (50.5, BM, 2), (52.5, EM, 1.25), (53.75, AS, 1.25), (55, GM, 2), (57, AC, 1), (58, D, 2)]
calm = lambda t: t < 5.5 or 28.5 <= t < 35 or 50.5 <= t < 55
for t, (c, root), d in SONG:
    up = 19 <= t < 28.5 or 43 <= t < 50 or t >= 55; q = calm(t)
    put(P, filt(pad(c + ([c[2] + 12] if up else []), d + .45), 950 if q else 2900 if up else 2100), t, .72 if q else .82)
    if q: put(B, bass(root, d - .1), t, .36)
    else:
        for k in np.arange(0, d, 2.0):
            for o, w in ((0, .42), (.75, .2), (1.0, .4), (1.5, .2), (1.75, .2)):
                if o < d - k: put(B, bass(root + (12 if o in (.75, 1.75) and root < 36 else 0), w), t + k + o, .48)
    run = [c[1], c[3], c[4], c[2] + 12, c[3] + 12, c[2] + 12, c[4], c[3]]
    for i in range(int(round(d * 4))):
        if q and i % 2 and t > 2: continue
        put(A, pluck(run[i % 8] + 12, .8, 1.0 if up else .75), t + i * .25, (.15 if q else .21) * (1 if i % 4 == 0 else .72), .55 * np.sin(i * 2.1))
beats = [t for t in np.arange(5.5, 58, .5) if not (13 <= t < 13.5 or 28 <= t < 35 or 42.5 <= t < 43 or 50 <= t < 55)]
for t in beats:
    put(K, kick(), t, .84); put(H, hat(.045), t + .25, .22, .15); [put(H, shaker(), t + k * .125, .09 if k % 2 else .14, -.35) for k in range(4)]
    if int(round(t * 2)) % 2: put(H, clap(), t, .28)
for t in np.arange(2.5, 5, 1): put(H, filt(clap(), 1500, "high"), t, .15, .3)
for t in list(np.arange(29.5, 35, 1)) + list(np.arange(51, 55, 1)): put(H, filt(clap(), 1500, "high"), t, .13, .3)
for a in (5.0, 13.0, 20.5, 34.5, 42.5, 54.5): [put(H, clap(), a + i / 12, .05 + .026 * i) for i in range(6)]
for t, m in ((5.5, 74), (6.25, 78), (7, 81), (8.5, 79), (10.8, 81), (11.5, 78), (12.25, 76), (16.5, 78), (17.75, 81), (19.25, 86), (20, 83), (21, 81), (22, 78), (22.75, 81), (25.85, 86), (26.6, 83), (27.25, 81), (36, 78), (37, 81), (38, 83), (40.7, 86), (41.5, 81), (43, 83), (43.75, 81), (44.5, 78), (45.5, 81), (46.25, 83), (48.3, 86), (49, 90), (49.75, 86), (55, 83), (55.75, 81), (56.5, 78), (57, 81)): put(V, bell(m, 1.9), t, .12, .22 * np.sin(t * 2))
for i, m in enumerate((62, 69, 74, 78, 81, 86)): put(V, bell(m, 2.0), 58 + i * .055, .12, -.5 + i * .2)

# ---- sound effects, timed to film.js
FX = bus()
def done(t, p=0, big=False): put(FX, ding(*((78, 81, 86, 90) if big else (81, 86)), gap=.08, d=1.3 if big else .9), t, .34 if big else .25, p); put(FX, popfx(980, 1.5, .08), t, .12, p); big and put(FX, shimmer(1.7), t + .04, .6)
def text(t, p=0): put(FX, popfx(600), t, .30, p); put(FX, ding(74, 78, d=.6), t + .02, .13, p)
def slide(t, g=.24, p=0): put(FX, whoosh(.6, 400, 3600, .4), t - .08, g, p)
text(.05); put(FX, whoosh(.8, 300, 4200, .5), 2.3, .22)
for i in range(5): put(FX, popfx(420 + 60 * i, 1.35, .14), 2.95 + i * .1, .16, -.5 + .25 * i)
for t in (5.15, 13.15, 20.65, 28.15, 34.65, 42.65, 50.15, 54.65): put(FX, whoosh(1.0, 260, 4700, .42), t, .48)
for t in (5.5, 21, 43, 55): put(FX, boom(), t, .42)
put(FX, popfx(500), 6.7, .28); [put(FX, click(), t, .05) for t in np.arange(7.0, 8.6, .075)]; slide(7.2); put(FX, ding(78, d=.8), 8.62, .2); slide(9.75, .18)
put(FX, popfx(320, 1.5, .09), 10.75, .34); put(FX, click(), 10.75, .3); done(11.05); slide(10.15, .2); put(FX, click(), 11.55, .4)
slide(13.9, .2); text(14.75, .1)
[put(FX, click(), a + .9 * e, .05) for a in (16.4, 18.1) for e in (.05, .16, .28, .4, .54, .7, .9)]
for t in (17.72, 19.2): put(FX, popfx(320, 1.5, .09), t, .32); put(FX, click(), t, .26)
done(19.3, 0, True); put(FX, popfx(210, 1.2, .16), 22.5, .5); put(FX, boom(), 22.5, .25); slide(22.8, .16); slide(23.4); done(25.92, .2, True)
text(29.05, -.3); slide(30.15); put(FX, ding(78, d=.8), 30.85, .18); text(31.05, .3)
for i in range(12): put(FX, click(), 36.25 + i * .095, .13, -.3)
put(FX, ding(81, d=.8), 37.4, .2); put(FX, popfx(520), 37.55, .18); done(38.0, -.3); put(FX, ding(74, 71, gap=.13, d=1.0), 38.3, .2, .3); slide(39.05); text(39.1, .1); done(40.8, .3); done(41.22, .3, True)
for t, p in ((43.55, .3), (44.75, -.3), (45.55, .3), (47.95, -.3)): text(t, p)
done(48.45, 0, True); put(FX, popfx(210, 1.2, .16), 48.4, .4)
for t in (51.35, 51.6): done(t, .3)
put(FX, ding(74, 71, gap=.13, d=1.1), 53.3, .26)
for i in range(5): put(FX, popfx(400 + 55 * i, 1.35, .14), 55.35 + i * .08, .16, -.5 + .25 * i)
put(FX, shimmer(), 56.0, .6); put(FX, popfx(520), 57.72, .26)
for t in (19.6, 26.2, 41.4, 48.8, 57.4): put(FX, whoosh(.9, 1800, 9000, .45), t, .09)  # light sweeps

vo = voice(VO); hall, room = ir(2.6, 5200), ir(.7, 6000); duck = pump(beats)
music = (P * .62 + wet(P, hall) * .30) * duck + B * (.35 + .65 * duck) * .62 + K * .60 + H * .62 + wet(H, room) * .10 + A * .95 + delay(A, .375) * .6 + wet(A, hall) * .34 + V + delay(V, .375) * .5 + wet(V, hall) * .6
speech = talking(vo); music *= (1 - .52 * np.clip(speech * 1.25, 0, 1))[:, None]
fx = (FX * .55 + wet(FX, hall) * .16) * (1 - .45 * np.clip(speech * 1.2, 0, 1))[:, None]
v2 = np.stack([vo, vo], 1); rest = music * .46 + fx * .82; mix = rest + v2 * 1.75 + wet(v2, room) * .07
mix = filt(mix, 28, "high") * curve([(0, 1), (59.2, 1), (END, 0)])[:, None]; master(mix)
db = lambda x, q: 20 * np.log10(np.sqrt(np.mean(x[q] ** 2)) + 1e-9)
for k, t in VO.items(): q = slice(int(t * SR), int((t + sf.info(f"audio/voice/{k}.wav").duration) * SR)); print(k, "voice over the rest", round(float(db(v2 * 1.75, q) - db(rest, q)), 1), "dB")
