"""Music, sound effects and mix for the opening of "The office", on the instruments in ../sound.py. Writes audio/mix.wav."""
import os, sys; sys.path.append(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
from sound import *; import sound
END = 17.5; N = sound.start(END)
VO = {"1a": .3, "1b": 3.45, "2a": 5.6, "2b": 7.55, "3a": 11.0, "9a": 14.1, "9b": 15.4}
D, AC, BM, GM = ([50, 57, 62, 66, 69], 38), ([49, 57, 61, 64, 69], 37), ([47, 57, 62, 66, 69], 35), ([43, 55, 59, 62, 69], 31)
P, K, B, A, H, V = bus(), bus(), bus(), bus(), bus(), bus()
for t, (c, root), d in [(0, BM, 1.5), (1.5, GM, 1.5), (3, D, 2), (5, GM, 2), (7, D, 2), (9, AC, 2), (11, BM, 1.65), (12.65, GM, 1.1), (13.75, D, 3.75)]:
    q = t < 3; put(P, filt(pad(c + ([] if q else [c[2] + 12]), d + .5), 950 if q else 2700), t, .7 if q else .85)
    if q: put(B, bass(root, d - .1), t, .34)
    else: [put(B, bass(root + (12 if o in (.75, 1.75) and root < 36 else 0), w), t + o, .48) for o, w in ((0, .42), (.75, .2), (1, .4), (1.5, .2), (1.75, .2)) if o < d]
    run = [c[1], c[3], c[4], c[2] + 12, c[3] + 12, c[2] + 12, c[4], c[3]]
    [put(A, pluck(run[i % 8] + 12, .8, .8), t + i * .25, (.12 if q else .2) * (1 if i % 4 == 0 else .7), .5 * np.sin(i * 2.1)) for i in range(int(d * 4)) if not (q and i % 2)]
beats = [t for t in np.arange(3, 16.5, .5)]
for t in beats: put(K, kick(), t, .84); put(H, hat(.045), t + .25, .2, .15); [put(H, shaker(), t + k * .125, .1, -.35) for k in range(4)]; int(round(t * 2)) % 2 and put(H, clap(), t, .26)
for i, m in enumerate((62, 69, 74, 78, 81, 86)): put(V, bell(m, 2.2), 13.8 + i * .055, .13, -.5 + i * .2)
for t, m in ((3, 81), (3.75, 78), (4.25, 86), (7, 78), (8, 81), (9.05, 86), (11.5, 78), (12.7, 83), (13.2, 86)): put(V, bell(m, 1.9), t, .12, .2)
FX = bus()
def tube(d): n = whoosh(d, 500, 2600, .6); return n + filt(rng.standard_normal((len(n), 2)), [220, 700], "band") * np.hanning(len(n))[:, None] * .5  # air through glass
def latch(): return boom()[:int(.5 * SR)] * .4 + np.pad(click(), (0, int(.5 * SR) - int(.035 * SR)))
put(FX, latch(), 2.98, .8); put(FX, whoosh(1.5, 180, 2400, .5), 3.0, .5)
for i in range(4): put(FX, click(), 3.75 + i * .25, .6, -.3 + .2 * i); put(FX, ding(74 + 4 * i, d=.7), 3.9 + i * .25, .2, -.3 + .2 * i)
put(FX, whoosh(1.8, 200, 4200, .5), 5.05, .5)
for t, d in ((5.35, 1.6), (9.75, 1.35), (13.6, 1.1), (14.5, 1.1)): put(FX, tube(d), t, .38, .4)
for t in (6.95, 11.05): put(FX, popfx(300, 1.6, .16), t, .5, .3); put(FX, ding(74, 78, d=.6), t + .05, .2, .2)
for i in range(3): put(FX, popfx(620 + 90 * i, 1.3, .07), 7.7 + i * .2, .22)
put(FX, ding(78, 81, 86, gap=.08, d=1.2), 9.05, .34); put(FX, shimmer(1.4), 9.1, .5)
for i in range(3): put(FX, popfx(560 + 70 * i), 11.35 + i * .14, .2, -.3 + .3 * i)
put(FX, whoosh(.5, 600, 4000, .6), 12.3, .2); put(FX, ding(78, 81, 86, 90, gap=.08, d=1.3), 12.75, .34); put(FX, whoosh(1.6, 200, 4400, .5), 13.15, .5); put(FX, shimmer(2), 13.9, .5)
vo = voice(VO); hall, room = ir(2.6, 5200), ir(.7, 6000); duck = pump(beats)
music = (P * .62 + wet(P, hall) * .3) * duck + B * (.35 + .65 * duck) * .62 + K * .6 + H * .62 + wet(H, room) * .1 + A * .95 + delay(A, .375) * .6 + wet(A, hall) * .34 + V + delay(V, .375) * .5 + wet(V, hall) * .6
speech = talking(vo); music *= (1 - .52 * np.clip(speech * 1.25, 0, 1))[:, None]; fx = (FX * .55 + wet(FX, hall) * .16) * (1 - .42 * np.clip(speech * 1.2, 0, 1))[:, None]
v2 = np.stack([vo, vo], 1); mix = music * .46 + fx * .85 + v2 * 1.75 + wet(v2, room) * .07; master(filt(mix, 28, "high") * curve([(0, 1), (16.8, 1), (END, 0)])[:, None])
