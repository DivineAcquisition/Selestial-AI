"""Music, sound effects and mix for "Your office, as a service", on the instruments in ../sound.py. Everything is synthesised;
only audio/voice is read. Unlike the other films it is dark and electronic: a low pulse, a gated pad and glassy arpeggios.

  pip install numpy scipy soundfile && python score.py
Writes audio/mix.wav (48 kHz stereo, -14 LUFS). 120 BPM, B minor opening into D major. Voice times are in cues.json.
"""
import json, os, sys; sys.path.append(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
from sound import *; import sound
CUES = json.load(open("cues.json")); END = CUES["end"]; VO = CUES["voice"]; N = sound.start(END)

def synth(m, d, cut=1400, res=3.2):  # a plucked saw whose filter falls
    x = saw(hz(m), d, -6) + saw(hz(m), d, 7); k = T(d); lo, hi = filt(x, 420), filt(x, cut * res); return (lo * .7 + hi * np.exp(-k * 9)) * env(len(k), .003, .06) * np.exp(-k * 2.4) * .5
def glass(m, d=1.4): t = T(d); f = hz(m); return (np.sin(2 * np.pi * f * t + .9 * np.sin(2 * np.pi * f * 2.76 * t) * np.exp(-t * 7)) * np.exp(-t * 3.4) + .3 * np.sin(2 * np.pi * f * 5.4 * t) * np.exp(-t * 16)) * env(len(t), .002, .2)
def sub(m, d): t = T(d); return np.sin(2 * np.pi * hz(m) * t) * env(len(t), .01, .08)
def drum(): t = T(.5); return np.sin(2 * np.pi * (42 * t + 120 / 30 * (1 - np.exp(-30 * t)))) * np.exp(-t * 7.5) + .1 * filt(rng.standard_normal(len(t)), 2500, "high") * np.exp(-t * 260)
def snap(): t = T(.34); n = filt(rng.standard_normal(len(t)), [1300, 7200], "band"); return n * (np.exp(-t * 26) + .3 * np.exp(-t * 9)) * .5

P, K, B, A, H, V = bus(), bus(), bus(), bus(), bus(), bus()
Bm, G, D, As, Em = ([47, 54, 59, 62, 66], 35), ([43, 55, 59, 62, 66], 31), ([50, 57, 62, 66, 69], 38), ([45, 57, 62, 64, 69], 33), ([52, 55, 59, 64, 66], 28)
SONG = [(0, Bm, 2), (2, G, 2), (4, Bm, 2), (6, D, 2), (8, Bm, 2), (10, G, 2), (12, D, 2), (14, As, 2), (16, Em, 1.4), (17.4, D, 1.6), (19, G, 2), (21, D, 2), (23, Em, 1.4), (24.4, Em, 1.35), (25.75, D, 1.25), (27, G, 2), (29, As, 1.3), (30.3, D, 1.7), (32, G, 2), (34, D, 2)]
beat = lambda t: 4 <= t < 7.4 or 10 <= t < 17.2 or 17.45 <= t < 23 or 25.74 <= t < 30 or 30.3 <= t < 34
for t, (c, root), d in SONG:
    big, thin = 17.4 <= t < 23 or 25.7 <= t < 34, t < 4 or 8 <= t < 10 or 23 <= t < 25.7
    x = filt(pad(c + ([c[2] + 12, c[3] + 12] if big else []), d + .5), 760 if thin else 3000 if big else 1700)
    if not thin: g = .42 + .58 * (np.sin(np.pi * ((np.arange(len(x)) / SR * 4) % 1)) ** .6); x = x * g[:, None]  # the gate: eight notes a bar
    put(P, x, t, .95 if big else .85)
    put(B, sub(root, d), t, .50 if thin else .40)
    if not thin:
        for o in np.arange(0, d, .25): put(B, bass(root + (12 if int(round(o * 4)) % 4 == 3 else 0), .2), t + o, .36 if big else .32)
    run = [c[1], c[3], c[2] + 12, c[4], c[3] + 12, c[2], c[4], c[1] + 12]
    for i in range(int(round(d * 8))):
        if thin and i % 4: continue
        put(A, synth(run[i % 8] + 12, .32, 900 if thin else 2300 if big else 1500), t + i * .125, (.15 if thin else .19 if big else .15) * (1 if i % 4 == 0 else .62), .7 * np.sin(i * 1.7))
beats = [t for t in np.arange(0, 34, .5) if beat(t)]
for t in beats:
    put(K, drum(), t, .95 if t in (4, 10, 26, 30.5) else .8); [put(H, hat(.03), t + o, g, .3) for o, g in ((.125, .07), (.25, .18), (.375, .08))]
    if int(round(t * 2)) % 2: put(H, snap(), t, .32)
for a in (3.5, 16.9, 25.4, 29.7): [put(H, snap(), a + i * .0625, .03 + .022 * i, -.4 + .1 * i) for i in range(8)]
for t, m in ((4, 74), (4.75, 78), (5.5, 81), (6.5, 78), (17.5, 81), (18, 86), (19, 83), (19.5, 86), (20.25, 90), (21.5, 86), (22, 81), (25.8, 81), (26.2, 86), (27, 83), (28, 86), (30.3, 86), (31, 90), (31.6, 93), (32.5, 90), (33.2, 86), (34, 81)): put(V, glass(m, 2.0), t, .15, .3 * np.sin(t * 3))
for i, m in enumerate((62, 69, 74, 78, 81, 86, 90)): put(V, glass(m, 2.4), 34 + i * .07, .12, -.6 + i * .2)

FX = bus()
def hum(d, a, b): t = T(d); f = np.linspace(a, b, len(t)); ph = 2 * np.pi * np.cumsum(f) / SR; return (np.sin(ph) + .4 * np.sin(2.01 * ph)) * env(len(t), d * .3, d * .5)
def tick(m): return glass(m, .28) * .8 + np.pad(click(), (0, int(.28 * SR) - int(.035 * SR)))
for i in range(12): put(FX, popfx(500 + 60 * (i * 5 % 7), 1.5, .08), .1 + i * .15, .13, rng.uniform(-.8, .8))  # the apps ask for you
put(FX, rise(1.75), 2.2, .55); put(FX, whoosh(1.5, 220, 6000, .92), 2.4, .6)
put(FX, boom(), 3.95, 1.0); put(FX, shimmer(2.6), 3.98, 1.0); put(FX, whoosh(1.2, 700, 9000, .12), 3.95, .5)
for t, g in ((7.05, .75), (9.65, .45), (12.0, .45), (13.55, .45), (17.0, .5), (18.7, .6), (22.4, .55), (26.15, .65), (30.0, .6)): put(FX, whoosh(1.1, 240, 4800, .5), t, g)  # the camera moves on
put(FX, popfx(520), 8.35, .36); put(FX, ding(74, 71, gap=.13, d=1.0), 8.4, .3)
for i in range(16): put(FX, tick(74 + [0, 4, 7, 12][i % 4]), 10.45 + i * .06, .10, -.6 + .08 * i)  # reading along the row
put(FX, hum(1.0, 180, 420), 10.45, .10)
for i in range(4): put(FX, tick(78 + 2 * i), 11.2 + i * .1, .2, .5)
for i in range(3): put(FX, ding(78 + 4 * i, d=.8), 12.84 + i * .2, .28, -.4)
put(FX, popfx(480), 14.35, .34, .3)
for i in range(3): put(FX, popfx(300, 1.1, .05), 15.2 + i * .17, .12, -.3)
put(FX, popfx(640), 15.95, .4, -.3); put(FX, ding(81, 86, d=1.0), 16.0, .3, -.2)
put(FX, boom(), 17.45, .8); put(FX, ding(74, 78, 81, 86, 90, gap=.07, d=1.6), 17.5, .42); put(FX, shimmer(2.2), 17.55, .8)
for t, p in ((19.75, -.4), (20.25, .4), (20.9, -.2)): put(FX, ding(81, 86, d=.9), t, .26, p)
put(FX, hum(2.6, 62, 58), 23.3, .30); put(FX, hum(1.35, 110, 110), 24.4, .20); put(FX, boom(), 24.42, .6); put(FX, ding(66, 65, gap=.2, d=1.2), 24.45, .32)
put(FX, click(), 25.72, .7); put(FX, boom(), 25.75, .7); put(FX, ding(78, 81, 86, gap=.08, d=1.4), 25.78, .4); put(FX, shimmer(1.8), 25.8, .8); put(FX, whoosh(1.0, 600, 8000, .2), 25.74, .5)
for i in range(3): put(FX, popfx(440 + 90 * i), 27.05 + i * .16, .28, -.5 + .5 * i); put(FX, whoosh(.6, 400, 5000, .8), 28.3 + i * .14, .3); put(FX, tick(81 + 4 * i), 28.98 + i * .14, .3)
put(FX, boom(), 29.1, .6); put(FX, rise(1.2), 29.1, .3); put(FX, boom(), 30.3, .9); put(FX, shimmer(2.8), 30.35, .9)
put(FX, popfx(520), 33.05, .3); put(FX, tick(86), 33.45, .2)

vo = voice(VO); hall, room = ir(3.0, 6000), ir(.7, 6000); duck = pump(beats)
music = (P * .66 + wet(P, hall) * .34) * duck + B * (.3 + .7 * duck) * .60 + K * .62 + H * .60 + wet(H, room) * .12 + (A + delay(A, .375, .42) * .7) * (.4 + .6 * duck) + wet(A, hall) * .35 + V + delay(V, .375) * .55 + wet(V, hall) * .7
speech = talking(vo); music *= curve([(0, 1), (24.36, 1), (24.44, .55), (25.6, .55), (25.74, 1), (END, 1)])[:, None] * (1 - .52 * np.clip(speech * 1.25, 0, 1))[:, None]  # everything waits with the job
fx = (FX * .55 + wet(FX, hall) * .2) * (1 - .42 * np.clip(speech * 1.2, 0, 1))[:, None]
v2 = np.stack([vo, vo], 1); rest = (music * .46 + fx * .85) * curve([(0, 1), (4.05, 1), (4.12, .7), (5.2, .7), (5.4, 1), (17.42, 1), (17.5, .5), (18.05, .5), (18.3, 1), (19.05, 1), (19.15, .78), (21.2, .78), (21.4, 1), (30.3, 1), (30.4, .76), (32.6, .76), (32.8, 1), (END, 1)])[:, None];  # room for the short lines
mix = rest + v2 * 1.75 + wet(v2, room) * .08
mix = filt(mix, 28, "high") * curve([(0, 1), (35.0, 1), (END, 0)])[:, None]; master(mix)
db = lambda x, q: round(20 * np.log10(np.sqrt(np.mean(x[q] ** 2)) + 1e-9), 1)
print("voice over the rest, dB:", {k: round(db(v2 * 1.75, q := slice(int(t * SR), int((t + sf.info(f"audio/voice/{k}.wav").duration) * SR))) - db(rest, q), 1) for k, t in VO.items()})
print("music / fx, dB:", {a: (db(music * .46, q := slice(int(a * SR), int(b * SR))), db(fx * .85, q)) for a, b in ((0, 4), (4, 8), (8, 10), (10, 17.4), (17.4, 23), (23, 25.7), (25.7, 30), (30, 36))})
