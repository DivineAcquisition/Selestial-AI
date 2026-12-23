"""Music, sound effects and mix for "Hand it over", on the instruments in ../sound.py. Everything is synthesised; only audio/voice is read.

  pip install numpy scipy soundfile && python score.py
Writes audio/mix.wav (48 kHz stereo, -14 LUFS). 120 BPM, D major, a bar is 2 s, so every scene in film.js starts on the grid.
"""
import os, sys; sys.path.append(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
from sound import *; import sound
END = 30; N = sound.start(END)
VO = {"1a": .3, "1b": 1.95, "2a": 4.0, "2b": 5.5, "2c": 6.85, "2d": 8.0, "3a": 10.05, "3b": 12.35, "4a": 15.15, "4b": 17.0, "5a": 20.2, "6a": 24.5, "6b": 27.25}

D, AC, BM, GM, EM, AS = ([50, 57, 62, 66, 69], 38), ([49, 57, 61, 64, 69], 37), ([47, 57, 62, 66, 69], 35), ([43, 55, 59, 62, 69], 31), ([52, 55, 59, 62, 66], 40), ([45, 57, 62, 64, 69], 33)
P, K, B, A, H, V = bus(), bus(), bus(), bus(), bus(), bus()
SONG = [(0, BM, 2), (2, GM, 2), (4, D, 2), (6, AC, 2), (8, GM, 2), (10, BM, 2), (12, GM, 1.3), (13.3, D, 1.7), (15, EM, 2), (17, BM, 1.7), (18.7, AS, 1.3), (20, D, 2), (22, AC, 2), (24, GM, 2), (26, D, 2), (28, D, 2)]
calm = lambda t: t < 4 or 15 <= t < 18.7
for t, (c, root), d in SONG:
    up = 20 <= t < 28; q = calm(t)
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
beats = [t for t in np.arange(4, 28, .5) if not (14.5 <= t < 18.75 or 23.5 <= t < 24)]
for t in beats:
    put(K, kick(), t, .84); put(H, hat(.045), t + .25, .22, .15); [put(H, shaker(), t + k * .125, .09 if k % 2 else .14, -.35) for k in range(4)]
    if int(round(t * 2)) % 2: put(H, clap(), t, .28)
for t in np.arange(2.5, 4, 1): put(H, filt(clap(), 1500, "high"), t, .15, .3)
for t in np.arange(15.5, 18.6, 1): put(H, filt(clap(), 1500, "high"), t, .13, .3)
for a in (3.5, 18.2, 23.5): [put(H, clap(), a + i / 12, .05 + .026 * i) for i in range(6)]
for t, m in ((4, 74), (4.75, 78), (5.25, 81), (6.5, 79), (7.5, 76), (9, 78), (10, 81), (11.5, 78), (13.3, 86), (14, 81), (18.75, 81), (20, 81), (20.75, 78), (21.5, 83), (22.25, 81), (23, 78), (24, 83), (24.75, 81), (25.5, 78), (26, 81), (26.75, 86)): put(V, bell(m, 1.9), t, .12, .22 * np.sin(t * 2))
for i, m in enumerate((62, 69, 74, 78, 81, 86)): put(V, bell(m, 2.0), 28 + i * .055, .12, -.5 + i * .2)

# ---- sound effects, timed to film.js
FX = bus()
for i, t in enumerate((.1, .32, .77)): put(FX, popfx(520 + 70 * i), t, .30, -.3 + .3 * i); put(FX, ding(74 + 2 * i, 78 + 2 * i, d=.7), t + .03, .17, -.3 + .3 * i)
put(FX, rise(.9), 2.7, .16); put(FX, whoosh(.8, 300, 5200, .45), 3.4, .45); put(FX, boom(), 3.95, .45)
put(FX, popfx(360, 1.6, .16), 4.0, .5); put(FX, ding(74, 81, d=1.0), 4.12, .24)  # the portrait arrives
put(FX, whoosh(.6, 400, 3400, .4), 4.8, .24); put(FX, popfx(640), 5.15, .22)
for i, t in enumerate((6.1, 7.4, 8.55)): put(FX, whoosh(.35, 600, 3600, .4), t - .55, .12); put(FX, popfx(700 + 90 * i, 1.4, .08), t, .26); put(FX, ding((78, 81, 86)[i], d=.8), t + .02, .22, -.2)
put(FX, whoosh(1.0, 260, 4600, .42), 9.55, .5)
for i in range(5): put(FX, popfx(420 + 50 * i, 1.2, .08), 10.72 + i * .3, .18, -.4)  # reading down the rows
put(FX, popfx(620), 12.45, .3); put(FX, whoosh(.5, 400, 3000, .55), 12.6, .24); put(FX, popfx(210, 1.2, .16), 13.12, .5)
put(FX, ding(78, 81, 86, 90, gap=.08, d=1.4), 13.26, .36); put(FX, shimmer(1.7), 13.3, .6)
put(FX, whoosh(1.0, 260, 4200, .42), 14.6, .45); put(FX, ding(74, 71, gap=.13, d=1.1), 15.86, .26); put(FX, popfx(360, 1.6, .16), 15.4, .34)
put(FX, whoosh(.4, 500, 3400, .4), 16.95, .16); put(FX, click(), 18.72, .55); put(FX, ding(78, 83, 86, d=1.1), 18.78, .32)
put(FX, whoosh(1.0, 260, 4600, .42), 19.45, .5)
for i in range(3): put(FX, popfx(560 + 80 * i), 20.9 + i * .26, .28, .3); put(FX, ding((81, 83, 86)[i], d=.8), 20.93 + i * .26, .22, .3)
for i in range(4): put(FX, popfx(420 + 70 * i, 1.35, .14), 20.52 + i * .1, .15, -.45 + .3 * i)
put(FX, whoosh(1.0, 300, 5200, .45), 23.45, .55); put(FX, boom(), 24.0, .6); put(FX, shimmer(), 24.6, .6)
for i in range(4): put(FX, popfx(400 + 60 * i, 1.35, .14), 24.4 + i * .1, .16, -.45 + .3 * i)
put(FX, popfx(520), 27.22, .26)
for t in (8.75, 13.4, 18.9, 21.9, 26.7): put(FX, whoosh(.9, 1800, 9000, .45), t, .09)  # light sweeps

vo = voice(VO); hall, room = ir(2.6, 5200), ir(.7, 6000); duck = pump(beats)
music = (P * .62 + wet(P, hall) * .30) * duck + B * (.35 + .65 * duck) * .62 + K * .60 + H * .62 + wet(H, room) * .10 + A * .95 + delay(A, .375) * .6 + wet(A, hall) * .34 + V + delay(V, .375) * .5 + wet(V, hall) * .6
speech = talking(vo); music *= (1 - .52 * np.clip(speech * 1.25, 0, 1))[:, None]
fx = (FX * .55 + wet(FX, hall) * .16) * (1 - .45 * np.clip(speech * 1.2, 0, 1))[:, None]
v2 = np.stack([vo, vo], 1); rest = music * .46 + fx * .82; mix = rest + v2 * 1.75 + wet(v2, room) * .07
mix = filt(mix, 28, "high") * curve([(0, 1), (29.2, 1), (END, 0)])[:, None]; master(mix)
db = lambda x, q: 20 * np.log10(np.sqrt(np.mean(x[q] ** 2)) + 1e-9)
for k, t in VO.items(): q = slice(int(t * SR), int((t + sf.info(f"audio/voice/{k}.wav").duration) * SR)); print(k, "voice over the rest", round(float(db(v2 * 1.75, q) - db(rest, q)), 1), "dB")
