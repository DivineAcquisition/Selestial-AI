"""Music, sound effects and mix for "Hand it off". Everything is synthesised here; only audio/voice is read.

  pip install numpy scipy soundfile && python score.py
Writes audio/mix.wav (48 kHz stereo, -14 LUFS). 120 BPM, D major. The instruments, the key and the mix are the Selestial
intro film's, so the films sound like one family; the arrangement and the effects follow film.js.
"""
import numpy as np, soundfile as sf
from scipy.signal import butter, sosfilt, sosfiltfilt, fftconvolve, resample_poly
SR, DUR = 48000, 60.0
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

# ---- harmony: (start, chord and bass note, length)
D, AC, BM, GM, EM = ([50, 57, 62, 66, 69], 38), ([49, 57, 61, 64, 69], 37), ([47, 57, 62, 66, 69], 35), ([43, 55, 59, 62, 69], 31), ([40, 55, 59, 64, 67], 28)
P, K, B, A, H, V = bus(), bus(), bus(), bus(), bus(), bus()
# 0-4: messages pile up. A tense pad, a ticking pluck that crowds itself, then a breath of nothing
put(P, filt(pad([47, 54, 59, 62], 2.0), 900), 0, .6); put(P, filt(pad([43, 55, 59, 61], 1.9), 1300), 1.9, .6)
for i in range(14): t = i * .25; put(A, pluck([71, 74, 78, 73][i % 4] - (12 if i % 2 else 0), .5, .6 + t / 4), t, .12 + .035 * t, .5 * (-1) ** i)
for i in range(12): t = 2 + i * .125; put(A, pluck(83 if i % 2 else 82, .25, 1), t, .03 + .008 * i, -.6 * (-1) ** i)
BARS = [(4, D, 2), (6, GM, 2), (8, D, 2), (10, AC, 2), (12, BM, 2), (14, GM, 2), (16, D, 2), (18, AC, 2), (20, D, 2), (22, GM, 2), (24, D, 2), (26, AC, 2), (28, BM, 2), (30, GM, 2), (32, D, 2), (34, EM, 2), (36, GM, 2), (38, AC, 2),
        (40, BM, 2), (42, GM, 2), (44, EM, 1), (45, AC, 1), (46, D, 2), (48, AC, 1), (49, GM, 1), (50, D, 2)]
quiet = lambda t: 40 <= t < 46
for t, (c, r), d in BARS:
    brk, lift = quiet(t), t >= 46 or 4 <= t < 12
    put(P, filt(pad(c + ([c[2] + 12] if lift else []), d + .45), 1000 if brk else 2900 if lift else 2000), t, .72 if brk else .76)
    for k in np.arange(0, d, 2.0):
        for o, q in (((0, .95), (1, .9)) if brk else ((0, .42), (.75, .2), (1.0, .4), (1.5, .2), (1.75, .2))):
            if o < d: put(B, bass(r + (12 if o in (.75, 1.75) or r < 30 else 0), q), t + k + o, .36 if brk else .5)
    arp = [c[2], c[3], c[4], c[3] + 12, c[2] + 12, c[4], c[3], c[4]]
    for i in range(int(d * 4)):
        if brk and i % 2: continue
        put(A, pluck(arp[i % 8] + 12, .8, 1.0 if lift else .7), t + i * .25, (.20 if lift else .16) * (1 if i % 4 == 0 else .72), .55 * np.sin(i * 2.1))
KICKS = [t for t in np.arange(4, 54, .5) if not quiet(t) and not 7.5 <= t < 8 and not 11.5 <= t < 12]
for t in KICKS:
    if t >= 52: put(K, kick(), t, .75); continue
    put(K, kick(), t, 1.0 if t in (4, 8, 46) else .84); put(H, hat(.045), t + .25, .20, .15)
    if int(round(t * 2)) % 2: put(H, clap(), t, .28)
    [put(H, shaker(), t + k * .125, .09 if k % 2 else .14, -.35) for k in range(4)]
for t in np.arange(40.5, 45, 1): put(H, filt(clap(), 1500, "high"), t, .15, .3)
for i in range(12): put(H, clap(), 45 + i / 12, .05 + .02 * i)
for t in (12, 22, 28, 34): [put(H, clap(), t - .25 + k * .125, .1 + .05 * k) for k in range(2)]
TUNE = [(4, 74), (4.5, 78), (5, 81), (8, 81), (8.75, 78), (9.5, 76), (10, 73), (11, 76), (46, 81), (46.75, 78), (47.5, 76), (48, 73), (49, 83), (49.75, 81), (50.5, 78), (51, 81)]
for t, m in TUNE: put(V, bell(m, 1.8), t, .13, .2 if int(t) % 2 else -.2)
# 52-60: home
for t, (c, r), d in ((52, D, 2.4), (54, GM, 2.4), (56, AC, 1.4), (57, GM, 1.5), (58, D, 2.0)): put(P, filt(pad(c + [c[2] + 12], d), 2700), t, .82); put(B, bass(r + (12 if t == 58 else 0), d - .5), t, .42)
for i in range(24): c = (D if i < 8 else GM if i < 16 else AC if i < 20 else GM)[0]; put(A, pluck(c[2 + i % 3] + 12, .9, .8), 52 + i * .25, .15 * (1 - i / 36), .5 * (-1) ** i)
for i, m in enumerate((62, 69, 74, 78, 81, 86)): put(V, bell(m, 2.0), 58 + i * .055, .12, -.5 + i * .2)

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
def purr(d, hi): t = T(d); f = np.interp(t, [0, d * .4, d], [48, hi, hi * .6]); ph = 2 * np.pi * np.cumsum(f) / SR; return filt(np.sin(ph) + .6 * np.sin(2 * ph) + .35 * np.sin(3 * ph) + .2 * np.sin(5 * ph), 700) * env(len(t), .06, .5)
def won(t, pan=0.0): put(FX, ding(78, 81, 86, gap=.085, d=1.3), t, .32, pan); put(FX, shimmer(1.4), t + .06, .42); put(FX, popfx(980, 1.5, .08), t, .14, pan)
# the pile: every message lands with a tap and a buzz, faster and faster
put(FX, buzz(.26), .06, .13)
for i, t in enumerate([.4, .85] + [1.2 + k * .17 for k in range(8)]): put(FX, popfx(420 + 45 * (i * 3 % 7), 1.4, .1), t, .24, .5 * (-1) ** i); put(FX, buzz(.2), t, .10 + .006 * i, -.3 * (-1) ** i)
put(FX, rise(1.5), 2.45, .24); put(FX, whoosh(.9, 300, 6000, .35), 3.55, .7); put(FX, boom(), 4.0, .75); put(FX, shimmer(1.6), 4.05, .4)
for i in range(4): t = 5.5 + i * .5; put(FX, whoosh(.4, 500, 4200, .75), t - .33, .2, -.5); put(FX, popfx(520 + 90 * i), t, .36, -.35); put(FX, ding([74, 78, 81, 86][i], d=1.0), t + .02, .24, -.2)
put(FX, whoosh(.8, 300, 5200, .55), 7.35, .6); put(FX, popfx(300, 1.7, .18), 7.98, .4); put(FX, boom(), 8.0, .5); put(FX, shimmer(1.8), 8.98, .45)
for i in range(4): put(FX, popfx(560 + 80 * i), 8.72 + i * .25, .22, -.5 + .33 * i)
for t in (11.65, 21.7, 27.7, 33.7, 39.65, 45.65, 51.65): put(FX, whoosh(1.0, 260, 4600, .42), t, .58)
# Dispatch
put(FX, popfx(420), 12.45, .3, .3); put(FX, ding(74, 71, gap=.13, d=1.0), 12.95, .22, .3)
for i in range(2): put(FX, popfx(640 - 90 * i), 14.5 + i * .3, .28, -.3)
put(FX, whoosh(.75, 700, 5200, .7), 14.95, .26, -.2); put(FX, popfx(700), 15.66, .32, -.2)
for i in range(12): put(FX, click(), 16.7 + i * .13, .035)
put(FX, popfx(760), 18.6, .34, -.2); won(19.27, .3); put(FX, purr(2.2, 110), 19.3, .16, .1)
# Sales
put(FX, popfx(520), 22.06, .3, -.3); put(FX, whoosh(.6, 400, 4200, .5), 23.65, .28)
for i in range(3): put(FX, popfx(880 + 120 * i, 1.2, .07), 24.2 + i * .26, .2, -.3)
put(FX, ding(74, 81, d=1.0), 24.95, .22, .3); put(FX, popfx(600), 25.6, .22); won(26.36, .3)
# Care
put(FX, popfx(520), 28.06, .3, -.3); put(FX, whoosh(.6, 400, 4200, .5), 28.95, .28); put(FX, popfx(420), 31.27, .22, -.4); put(FX, whoosh(.75, 500, 4800, .5), 31.5, .36); put(FX, popfx(300, 1.6, .16), 32.26, .4, .4); won(32.42, .4)
# Recruiter
put(FX, whoosh(.6, 400, 4200, .5), 33.98, .26)
for i, t in enumerate((34.7, 35.95, 37.1)): put(FX, popfx(620 + 110 * i), t, .3, -.3); put(FX, ding(74 + [0, 4, 7][i], d=.9), t, .2, -.2)
put(FX, shimmer(1.2), 37.3, .35); put(FX, ding(74, 71, gap=.13, d=1.1), 38.3, .24)
# your rules
put(FX, boom(), 40.0, .5)
for i, t in enumerate((40.45, 41.0, 42.4)): put(FX, whoosh(.45, 400, 3600, .6), t - .1, .2); put(FX, popfx([620, 700, 460][i]), t + .4, .3, .3)
put(FX, ding(74, 71, gap=.13, d=1.2), 42.82, .26, .3)
# four flips, then the one that is yours
for i in range(4): put(FX, whoosh(.3, 700, 5200, .6), 46.72 + i * .5, .2); put(FX, ding([78, 81, 86, 90][i], d=1.0), 46.93 + i * .5, .26, -.3 + .2 * i)
put(FX, whoosh(.5, 400, 4000, .6), 48.7, .3); put(FX, buzz(.24), 48.95, .09); put(FX, ding(74, 71, gap=.13, d=1.2), 49.3, .28)
put(FX, rise(1.4), 50.6, .24); put(FX, boom(), 52.0, .7); put(FX, shimmer(), 52.8, .6)
for i in range(4): put(FX, popfx(420 + 70 * i, 1.35, .14), 52.4 + i * .1, .16, -.45 + .3 * i)
put(FX, popfx(520), 55.0, .32); put(FX, ding(81, 86, d=1.2), 55.04, .22)
for t in (6.0, 16.1, 25.0, 30.0, 49.6, 57.5): put(FX, whoosh(.9, 1800, 9000, .45), t, .09)  # light sweeps

# ---- voice
VO = {"1a": .3, "1b": 2.0, "2a": 4.25, "3a": 8.2, "4a": 12.35, "4b": 14.05, "4c": 18.45, "5a": 22.35, "5b": 23.85, "6a": 28.35, "6b": 30.45, "7a": 34.3, "7b": 35.5, "7c": 38.25, "8a": 40.3, "8b": 42.4, "9a": 46.3, "9b": 48.85, "0a": 52.45, "0b": 54.95}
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
for t in KICKS:
    i = int(t * SR); k = T(.42); j = min(N, i + len(k)); duck[i:j] = np.minimum(duck[i:j], 1 - .55 * np.exp(-k * 9)[:j - i])
duck = sosfiltfilt(butter(1, 60 / (SR / 2), output="sos"), duck)[:, None]
music = (P * .62 + wet(P, hall) * .30) * duck + B * (.35 + .65 * duck) * .62 + K * .60 + H * .62 + wet(H, room) * .10 + A * .95 + delay(A, .375) * .6 + wet(A, hall) * .34 + V + delay(V, .375) * .5 + wet(V, hall) * .6
speech = sosfiltfilt(butter(1, 3.2 / (SR / 2), output="sos"), (np.sqrt(np.maximum(filt(vo ** 2, 20, o=1), 0)) > .012).astype(float))
music *= (1 - .50 * np.clip(speech * 1.25, 0, 1))[:, None]
fx = FX * .55 + wet(FX, hall) * .16
fx *= (1 - .45 * np.clip(speech * 1.2, 0, 1))[:, None]
v2 = np.stack([VOm, VOm], 1); mix = music * .47 + fx * .85 + v2 * 1.75 + wet(v2, room) * .07
mix = filt(mix, 28, "high"); mix *= curve([(0, 1), (59.2, 1), (60, 0)])[:, None]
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
