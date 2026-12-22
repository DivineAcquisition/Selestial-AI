"""Music, sound effects and mix for the intro film. Everything is synthesised here; only audio/voice is read.

  pip install numpy scipy soundfile && python score.py
Writes audio/mix.wav (48 kHz stereo). 120 BPM, D major, a bar is 2 s, so every cut in film.js is on the grid.
"""
import numpy as np, soundfile as sf
from scipy.signal import butter, sosfilt, sosfiltfilt, fftconvolve, resample_poly
SR, DUR = 48000, 62.0
N = int(SR * DUR); rng = np.random.default_rng(4)
hz = lambda m: 440 * 2 ** ((m - 69) / 12)
T = lambda d: np.arange(int(d * SR)) / SR
def filt(x, f, kind="low", o=2): return sosfilt(butter(o, np.clip(np.array(f) / (SR / 2), 1e-5, .999), kind, output="sos"), x, axis=0)
def bus(): return np.zeros((N, 2))
def put(b, x, t, g=1.0, pan=0.0):
    if x.ndim == 1: a = (pan + 1) * np.pi / 4; x = np.stack([x * np.cos(a), x * np.sin(a)], 1) * 1.2
    i = int(t * SR); j = 0
    if i < 0: j = -i; i = 0
    n = min(len(x) - j, N - i)
    if n > 0: b[i:i + n] += g * x[j:j + n]
def env(n, a, r): e = np.ones(n); A, R = max(1, int(a * SR)), max(1, int(r * SR)); e[:A] = np.linspace(0, 1, A); e[-R:] *= np.linspace(1, 0, R) ** 1.5; return e
def curve(points): t = np.arange(N) / SR; x, y = zip(*points); return np.interp(t, x, y)

# ---- instruments
def saw(f, d, det=0.0):  # band-limited enough once low-passed
    t = T(d); ph = (f * 2 ** (det / 1200) * t + rng.random()) % 1; dt = f / SR; s = 2 * ph - 1
    m = ph < dt; s[m] -= (2 * ph[m] / dt - (ph[m] / dt) ** 2 - 1); m = ph > 1 - dt; q = (ph[m] - 1) / dt; s[m] -= q * q + 2 * q + 1; return s
def pad(ch, d):
    L = np.zeros(int(d * SR)); R = L.copy()
    for m in ch:
        for c in (-11, -4, 5, 12): (L if c < 0 else R)[:] += saw(hz(m), d, c); 
        s = np.sin(2 * np.pi * hz(m) * T(d)); L += s * .6; R += s * .6
    return np.stack([L, R], 1) * env(len(L), .35, .55)[:, None] / len(ch) / 3
def pluck(m, d=.9, br=1.0):  # soft FM mallet
    t = T(d); f = hz(m); mod = np.sin(2 * np.pi * f * 3.01 * t) * 1.6 * br * np.exp(-t * 26)
    return (np.sin(2 * np.pi * f * t + mod) * np.exp(-t * 6.5) + .25 * np.sin(4 * np.pi * f * t) * np.exp(-t * 13)) * env(len(t), .002, .05)
def bell(m, d=2.6):
    t = T(d); f = hz(m); return (np.sin(2 * np.pi * f * t + 1.1 * np.sin(2 * np.pi * f * 3.5 * t) * np.exp(-t * 5)) * np.exp(-t * 2.2)) * env(len(t), .003, .2)
def bass(m, d): t = T(d); f = hz(m); return np.tanh(1.5 * (np.sin(2 * np.pi * f * t) + .28 * np.sin(4 * np.pi * f * t) + .1 * np.sin(6 * np.pi * f * t))) * env(len(t), .006, .07)
def kick(): t = T(.42); return np.sin(2 * np.pi * (46 * t + 105 / 34 * (1 - np.exp(-34 * t)))) * np.exp(-t * 9.5) + .16 * filt(rng.standard_normal(len(t)), 3500, "high") * np.exp(-t * 320)
def clap():
    t = T(.3); n = filt(rng.standard_normal(len(t)), [900, 6500], "band"); e = np.exp(-t * 21)
    for o in (.0, .011, .022): e += .8 * (t >= o) * np.exp(-np.maximum(t - o, 0) * 170)
    return n * e * .5
def hat(d=.05): t = T(d * 4); return filt(rng.standard_normal(len(t)), 7800, "high", 4) * np.exp(-t / d) * .5
def shaker(): t = T(.09); return filt(rng.standard_normal(len(t)), [5000, 11000], "band") * np.sin(np.pi * t / .09) ** 2 * .4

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
def whoosh(d=.9, lo=300, hi=5200, peak=.55):
    n = int(d * SR); x = rng.standard_normal((n, 2)); k = np.linspace(0, 1, n); e = np.where(k < peak, (k / peak) ** 2.2, ((1 - k) / (1 - peak)) ** 1.6); out = np.zeros((n, 2)); W = 1024; win = np.hanning(W)[:, None]
    for i in range(0, n - W, W // 2): c = lo * (hi / lo) ** e[i + W // 2]; out[i:i + W] += filt(x[i:i + W], [c * .55, min(c * 1.6, 20000)], "band", 1) * win
    return out * e[:, None]
def popfx(f=620, up=1.6, d=.11): t = T(d); return np.sin(2 * np.pi * np.cumsum(f * (1 + (up - 1) * (1 - np.exp(-t * 60)))) / SR) * np.exp(-t * 34) * env(len(t), .002, .02)
def ding(*ms, gap=.075, d=.9): 
    x = np.zeros(int((gap * len(ms) + d) * SR))
    for i, m in enumerate(ms): b = bell(m, d); k = int(i * gap * SR); x[k:k + len(b)] += b
    return x
def boom(): t = T(2.2); return (np.sin(2 * np.pi * (38 * t + 60 / 9 * (1 - np.exp(-9 * t)))) * np.exp(-t * 2.4) + .2 * filt(rng.standard_normal(len(t)), 900) * np.exp(-t * 7))
def click(): t = T(.035); return filt(rng.standard_normal(len(t)), [1800, 7000], "band") * np.exp(-t * 190) + .5 * np.sin(2 * np.pi * 1500 * t) * np.exp(-t * 170)
def shimmer(d=2.4):
    x = np.zeros((int(d * SR), 2))
    for i in range(26): put_ = bell(rng.choice([86, 90, 93, 98, 102]), .9); k = int(rng.random() ** 1.6 * (d - 1) * SR); a = rng.random(); x[k:k + len(put_), 0] += put_ * a; x[k:k + len(put_), 1] += put_ * (1 - a)
    return x * .14
def rise(d):
    n = int(d * SR); k = np.linspace(0, 1, n); x = rng.standard_normal((n, 2)); out = np.zeros((n, 2)); W = 2048; win = np.hanning(W)[:, None]
    for i in range(0, n - W, W // 2): c = 400 * 18 ** k[i + W // 2]; out[i:i + W] += filt(x[i:i + W], [c * .6, c * 1.4], "band", 1) * win
    f = 110 * 2 ** (2 * k); tone = np.sin(2 * np.pi * np.cumsum(f) / SR) * .22; return (out + tone[:, None]) * (k ** 2.4)[:, None]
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
vo = np.zeros(N)
for k, t in VO.items():
    x, r = sf.read(f"audio/voice/{k}.wav"); x = resample_poly(x, SR // 1000, r // 1000); i = int(t * SR); vo[i:i + len(x)] += x / np.sqrt(np.mean(x[np.abs(x) > .02] ** 2)) * .12
vo = filt(vo, 85, "high"); vo = vo + .22 * filt(vo, 3200, "high", 1) - .12 * filt(vo, [220, 420], "band", 1)
lev = np.sqrt(np.maximum(filt(vo ** 2, 14, o=1), 1e-9)); vo *= np.minimum(1, (.13 / np.maximum(lev, 1e-4)) ** .5); VOm = vo

# ---- space and glue
def ir(d, br): n = int(d * SR); k = np.arange(n) / SR; x = rng.standard_normal((n, 2)) * np.exp(-k * 6.9 / d)[:, None]; x = filt(filt(x, br), 220, "high"); return x / np.sqrt((x ** 2).sum(0))
def wet(x, i): return np.stack([fftconvolve(x[:, c], i[:, c])[:N] for c in (0, 1)], 1)
hall, room = ir(2.6, 5200), ir(.7, 6000)
def delay(x, t, fb=.36, n=4):
    out = np.zeros_like(x)
    for i in range(1, n + 1): k = int(t * i * SR); out[k:] += (x[:-k] if i % 2 else x[:-k, ::-1]) * fb ** i
    return out
duck = np.ones(N)  # sidechain from the kick
for t in list(np.arange(12, 42, .5)) + list(np.arange(48, 58, .5)):
    if 33.5 <= t < 34: continue
    i = int(t * SR); k = T(.42); j = min(N, i + len(k)); duck[i:j] = np.minimum(duck[i:j], 1 - .55 * np.exp(-k * 9)[:j - i])
duck = sosfiltfilt(butter(1, 60 / (SR / 2), output="sos"), duck)[:, None]
music = (P * .62 + wet(P, hall) * .30) * duck + B * (.35 + .65 * duck) * .62 + K * .60 + H * .62 + wet(H, room) * .10 + A * .95 + delay(A, .375) * .6 + wet(A, hall) * .34 + V + delay(V, .375) * .5 + wet(V, hall) * .6
speech = sosfiltfilt(butter(1, 3.2 / (SR / 2), output="sos"), (np.sqrt(np.maximum(filt(vo ** 2, 20, o=1), 0)) > .012).astype(float))
music *= (1 - .50 * np.clip(speech * 1.25, 0, 1))[:, None]
fx = FX * .55 + wet(FX, hall) * .16
fx *= (1 - .25 * np.clip(speech * 1.2, 0, 1))[:, None]
v2 = np.stack([VOm, VOm], 1); mix = music * .47 + fx * .85 + v2 * 1.75 + wet(v2, room) * .07
mix = filt(mix, 28, "high"); mix *= curve([(0, 1), (60.6, 1), (62, 0)])[:, None]
mix = np.tanh(mix / np.abs(mix).max() * 1.2); mix *= .84 / np.abs(mix).max()
# master: a fixed gain to -14 LUFS into a limiter, so nothing pumps
sf.write("/tmp/premaster.wav", mix, SR, subtype="PCM_24")
import re, subprocess
def loud(f): return float(re.findall(r"I:\s+(-?[\d.]+) LUFS", subprocess.run(["ffmpeg", "-hide_banner", "-i", f, "-af", "ebur128", "-f", "null", "-"], capture_output=True, text=True).stderr)[-1])
g = -14 - loud("/tmp/premaster.wav")
for _ in range(3):
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", "/tmp/premaster.wav", "-af", f"volume={g:.2f}dB,aresample=192000,alimiter=limit=0.84:attack=3:release=60:level=false,aresample={SR}", "-c:a", "pcm_s16le", "audio/mix.wav"], check=True); g += -14 - loud("audio/mix.wav")
print("mix", loud("audio/mix.wav"), "LUFS")
for a, b in ((0, 8), (8, 12), (12, 18), (18, 42), (42, 48), (48, 56), (56, 62)):
    q = slice(int(a * SR), int(b * SR)); db = lambda x: round(20 * np.log10(np.sqrt(np.mean(x[q] ** 2)) + 1e-9), 1); print(f"{a:>2}-{b:<2} music {db(music*.47)}  fx {db(fx*.85)}  voice {db(v2*1.75)}")
