"""Music, sound effects and mix for "Keep driving". Everything is synthesised here; only audio/voice is read.

  pip install numpy scipy soundfile && python score.py
Writes audio/mix.wav (48 kHz stereo, -14 LUFS). 120 BPM, D major. The instruments, the key and the mix are the Selestial
intro film's, so the two sound like one family; the arrangement and the effects follow film.js.
"""
import numpy as np, soundfile as sf
from scipy.signal import butter, sosfilt, sosfiltfilt, fftconvolve, resample_poly
SR, DUR = 48000, 30.0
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

# ---- harmony: (start, chord, bass note, length)
D, AC, BM, GM = ([50, 57, 62, 66, 69], 38), ([49, 57, 61, 64, 69], 37), ([47, 57, 62, 66, 69], 35), ([43, 55, 59, 62, 69], 31)
P, K, B, A, H, V = bus(), bus(), bus(), bus(), bus(), bus()
# 0-3: a low, unresolved pad and a ticking pluck, then half a second of nothing
put(P, filt(pad([47, 54, 59, 62], 2.6), 900), 0, .62)
for i in range(10): t = i * .25; put(A, pluck([71, 74, 78, 74][i % 4] - (12 if i % 2 else 0), .5, .6 + t / 5), t, .13 + .03 * t, .5 * (-1) ** i)
BARS = [(3, D, 1), (4, GM, 2), (6, D, 2), (8, AC, 2), (10, BM, 2), (12, GM, 2), (14, BM, 2), (16, GM, 2), (18, D, 2), (20, AC, 1), (21, GM, 1), (22, D, 2)]
for t, (c, r), d in BARS:
    lift, brk = t >= 18, 14 <= t < 18
    put(P, filt(pad(c + ([c[2] + 12] if lift else []), d + .45), 1050 if brk else 2900 if lift or t < 6 else 2100), t, .78 if not brk else .7)
    for k in np.arange(0, d, 2.0):
        for o, q in (((0, .95), (1, .9)) if brk else ((0, .42), (.75, .2), (1.0, .4), (1.5, .2), (1.75, .2))):
            if o < d: put(B, bass(r + (12 if o in (.75, 1.75) else 0), q), t + k + o, .36 if brk else .5)
    arp = [c[2], c[3], c[4], c[3] + 12, c[2] + 12, c[4], c[3], c[4]]
    for i in range(int(d * 4)):
        if brk and i % 2: continue
        put(A, pluck(arp[i % 8] + 12, .8, 1.0 if lift or t < 6 else .7), t + i * .25, .20 * (1 if i % 4 == 0 else .72), .55 * np.sin(i * 2.1))
for t in np.arange(3, 24, .5):
    if 14 <= t < 18: continue
    put(K, kick(), t, .86 if t != 3 else 1.0); put(H, hat(.045), t + .25, .22, .15)
    if int(round(t * 2)) % 2: put(H, clap(), t, .30)
    [put(H, shaker(), t + k * .125, .10 if k % 2 else .15, -.35) for k in range(4)]
for t in (14.5, 15.5, 16.5): put(H, filt(clap(), 1500, "high"), t, .16, .3)
for i in range(12): put(H, clap(), 17 + i / 12, .05 + .02 * i)
for t, m in ((3, 74), (3.5, 78), (4, 81), (5, 78), (18, 81), (18.75, 78), (19.5, 76), (20.5, 78), (21, 81), (21.75, 83), (22.5, 81), (23, 78)): put(V, bell(m, 1.8), t, .13, .2 if t > 10 else -.2)
# 24-30: home
for t, c, r, d in ((24, D[0] + [74], 38, 2.6), (26, GM[0] + [71], 31, 2.4), (28, [50, 57, 62, 66, 69, 74], 26, 2.0)): put(P, filt(pad(c, d), 2700), t, .85); put(B, bass(r + 12 if r < 30 else r, d - .5), t, .42)
for i in range(16): c = (D if i < 8 else GM)[0]; put(A, pluck(c[2 + i % 3] + 12, .9, .8), 24 + i * .25, .16 * (1 - i / 26), .5 * (-1) ** i)
for i in range(4): put(K, kick(), 24 + i * .5, .75)
for i, m in enumerate((62, 69, 74, 78, 81, 86)): put(V, bell(m, 2.0), 28 + i * .055, .12, -.5 + i * .2)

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
def buzz(d=.34): t = T(d); return (np.sin(2 * np.pi * 172 * t) + .5 * np.sin(2 * np.pi * 344 * t)) * (.6 + .4 * np.sign(np.sin(2 * np.pi * 27 * t))) * env(len(t), .008, .08)
def tyres(points):  # road noise; louder and brighter with speed
    x = rng.standard_normal((N, 2)); v = curve(points)[:, None]; return (filt(x, [70, 420], "band", 1) * v * .55 + filt(x, [500, 1700], "band", 1) * v ** 2 * .22)
def screech(d=.5): t = T(d); f = 900 - 240 * t / d; return (np.sin(2 * np.pi * np.cumsum(f) / SR) * .5 + filt(rng.standard_normal(len(t)), [900, 2600], "band") * .5) * np.sin(np.pi * t / d) ** 2
def purr(d, hi): t = T(d); f = np.interp(t, [0, d * .4, d], [48, hi, hi * .82]); ph = 2 * np.pi * np.cumsum(f) / SR; return filt(np.sin(ph) + .6 * np.sin(2 * ph) + .35 * np.sin(3 * ph) + .2 * np.sin(5 * ph), 700) * env(len(t), .06, .5)
FX += tyres([(0, .25), (2.6, .25), (3.3, .34), (4, .5), (5.6, .5), (6.2, 0), (17.8, 0), (18.2, .42), (20.4, .06), (20.6, 0), (30, 0)])
put(FX, buzz(), .32, .16); put(FX, buzz(.2), .72, .11); put(FX, ding(81, 86), .34, .34)
put(FX, rise(1.0), 1.95, .20)
put(FX, boom(), 3.0, .62); put(FX, whoosh(.7, 300, 6500, .4), 2.6, .62); put(FX, purr(2.7, 118), 3.0, .12); put(FX, shimmer(1.6), 3.05, .4)
put(FX, popfx(520), 4.45, .34, -.3); put(FX, ding(78, 81, 86, gap=.08, d=1.1), 4.52, .26, -.2)
for t, g in ((5.72, .6), (13.68, .6), (17.7, .6), (23.68, .7)): put(FX, whoosh(1.0, 260, 4600, .42), t, g)
for t, f in ((6.3, 560), (8.15, 660), (10.35, 760), (11.35, 560), (14.95, 560), (15.75, 480)): put(FX, popfx(f), t, .30, .2)
for i in range(9): put(FX, click(), 7.06 + i * .115, .06)
put(FX, whoosh(.5, 500, 4200, .4), 8.15, .28)
for i in range(3): put(FX, popfx(880 + 120 * i, 1.2, .07), 8.7 + i * .24, .20, -.4)
put(FX, ding(74, 81, d=1.0), 9.3, .24, -.3); put(FX, whoosh(.5, 400, 3000, .4), 10.65, .22); put(FX, click(), 11.46, .5)
put(FX, ding(78, 81, 86, gap=.09, d=1.3), 12.74, .34); put(FX, shimmer(1.5), 12.8, .5); put(FX, popfx(980, 1.5, .08), 12.7, .14)
put(FX, ding(74, 71, gap=.13, d=1.1), 15.75, .22)
put(FX, whoosh(.42, 500, 3500, .8), 19.5, .22); put(FX, popfx(300, 1.5, .16), 19.92, .42, .4)
put(FX, buzz(), 20.92, .13); put(FX, ding(78, 81, 86, 90, gap=.08, d=1.5), 20.95, .38); put(FX, shimmer(1.7), 21.42, .6); put(FX, popfx(980, 1.5, .08), 21.4, .16)
put(FX, rise(1.3), 22.7, .24); put(FX, boom(), 24.0, .7); put(FX, shimmer(), 25.0, .7)
for i in range(4): put(FX, popfx(420 + 70 * i, 1.35, .14), 24.75 + i * .1, .16, -.45 + .3 * i)
put(FX, popfx(520), 27.0, .3)
for t in (4.6, 9.7, 12.9, 16.1, 21.5, 28.0): put(FX, whoosh(.9, 1800, 9000, .45), t, .10)  # light sweeps

# ---- voice
VO = {"1a": .35, "1b": 3.04, "2a": 4.5, "2b": 8.35, "2c": 10.55, "2d": 12.15, "3a": 14.5, "4a": 18.5, "4b": 20.4, "5a": 24.5, "5b": 26.62}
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
for t in list(np.arange(3, 14, .5)) + list(np.arange(18, 26, .5)):
    i = int(t * SR); k = T(.42); j = min(N, i + len(k)); duck[i:j] = np.minimum(duck[i:j], 1 - .55 * np.exp(-k * 9)[:j - i])
duck = sosfiltfilt(butter(1, 60 / (SR / 2), output="sos"), duck)[:, None]
music = (P * .62 + wet(P, hall) * .30) * duck + B * (.35 + .65 * duck) * .62 + K * .60 + H * .62 + wet(H, room) * .10 + A * .95 + delay(A, .375) * .6 + wet(A, hall) * .34 + V + delay(V, .375) * .5 + wet(V, hall) * .6
speech = sosfiltfilt(butter(1, 3.2 / (SR / 2), output="sos"), (np.sqrt(np.maximum(filt(vo ** 2, 20, o=1), 0)) > .012).astype(float))
music *= (1 - .50 * np.clip(speech * 1.25, 0, 1))[:, None]
fx = FX * .55 + wet(FX, hall) * .16
fx *= (1 - .45 * np.clip(speech * 1.2, 0, 1))[:, None]
v2 = np.stack([VOm, VOm], 1); mix = music * .47 + fx * .85 + v2 * 1.75 + wet(v2, room) * .07
mix = filt(mix, 28, "high"); mix *= curve([(0, 1), (29.3, 1), (30, 0)])[:, None]
mix = np.tanh(mix / np.abs(mix).max() * 1.2); mix *= .84 / np.abs(mix).max()
# master: a fixed gain to -14 LUFS into a limiter, so nothing pumps
import os, re, subprocess, tempfile
PRE = os.path.join(tempfile.mkdtemp(), "premaster.wav"); sf.write(PRE, mix, SR, subtype="PCM_24")
def loud(f): return float(re.findall(r"I:\s+(-?[\d.]+) LUFS", subprocess.run(["ffmpeg", "-hide_banner", "-i", f, "-af", "ebur128", "-f", "null", "-"], capture_output=True, text=True).stderr)[-1])
g = -14 - loud(PRE)
for _ in range(3):
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", PRE, "-af", f"volume={g:.2f}dB,aresample=192000,alimiter=limit=0.84:attack=3:release=60:level=false,aresample={SR}", "-c:a", "pcm_s16le", "audio/mix.wav"], check=True); g += -14 - loud("audio/mix.wav")
print("mix", loud("audio/mix.wav"), "LUFS")
for k, t in VO.items():  # how far the voice stands above everything else, line by line
    q = slice(int(t * SR), int((t + sf.info(f"audio/voice/{k}.wav").duration) * SR)); db = lambda x: 20 * np.log10(np.sqrt(np.mean(x[q] ** 2)) + 1e-9); print(k, "voice over the rest", round(db(v2 * 1.75) - db(music * .47 + fx * .85), 1), "dB")
