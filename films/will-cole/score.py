"""Music, sound effects and mix for "Will Cole". The music and effects are synthesised here; audio/voice and audio/will are read.

  pip install numpy scipy soundfile && python score.py [words|feed]
Writes audio/mix.wav, audio/mix-words.wav for the cut without a number, or audio/mix-feed.wav for the feed variation (48 kHz stereo, -14 LUFS). 120 BPM, D major. The instruments, the key and the mix are the Selestial
intro film's, so the films sound like one family; the arrangement and the effects follow film.js.
"""
import sys
import numpy as np, soundfile as sf
from times import END, TEAM, X as SHIFT, times
from scipy.signal import butter, sosfilt, sosfiltfilt, fftconvolve, resample_poly
CUT = sys.argv[1] if len(sys.argv) > 1 else "result"; X = SHIFT[CUT]; S2, S3, S4 = 6 + X, TEAM + X, END + X
SR, DUR = 48000, 30.0 + X; OUT = "audio/mix.wav" if CUT == "result" else f"audio/mix-{CUT}.wav"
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
# warm and forward, then out of Will's way, then the team arrives, then home
BARS = {"result": [(0, D, 2), (2, GM, 2), (4, AC, 2)], "words": [(0, D, 2), (2, AC, 1)], "feed": [(0, D, .58)]}[CUT] + [(t + X, c, d) for t, c, d in ((6, BM, 2), (8, GM, 2), (10, D, 2), (12, AC, 2), (14, GM, 2), (16, AC, 1.75), (17.75, D, 2), (19.75, GM, 2), (21.75, AC, 2)) if t + X >= 0]
quiet = lambda t: S2 <= t < S3
for t, (c, r), d in BARS:
    brk, lift = quiet(t), t >= S3
    put(P, filt(pad(c + ([c[2] + 12] if lift else []), d + .45), 1000 if brk else 2900 if lift else 2000), t, .7)
    for k in np.arange(0, d, 2.0):
        for o, q in (((0, .95), (1, .9)) if brk else ((0, .42), (.75, .2), (1.0, .4), (1.5, .2), (1.75, .2))):
            if o < d: put(B, bass(r + (12 if o in (.75, 1.75) or r < 30 else 0), q), t + k + o, .3 if brk else .5)
    arp = [c[2], c[3], c[4], c[3] + 12, c[2] + 12, c[4], c[3], c[4]]
    for i in range(int(d * 4)):
        if brk and i % 2: continue
        put(A, pluck(arp[i % 8] + 12, .8, 1.0 if lift else .7), t + i * .25, (.20 if lift else .13 if brk else .17) * (1 if i % 4 == 0 else .72), .55 * np.sin(i * 2.1))
KICKS = [*np.arange(0, S2, .5), *np.arange(S3, S4 - .5, .5), *np.arange(S4, S4 + 2, .5)]
for t in KICKS:
    if t >= S4: put(K, kick(), t, .75); continue
    put(K, kick(), t, .84); put(H, hat(.045), t + .25, .20, .15)
    if int(round((t - (S3 if t >= S3 else 0)) * 2)) % 2: put(H, clap(), t, .26)
    [put(H, shaker(), t + k * .125, .09 if k % 2 else .14, -.35) for k in range(4)]
for i in range(8): put(H, clap(), S3 - .67 + i / 12, .05 + .025 * i)
TUNE = [*([] if CUT == "feed" else [(0, 74), (.75, 78), (1.5, 81)]), *((S3 + t, m) for t, m in ((0, 81), (.75, 78), (1.5, 76), (2, 74), (3, 78), (4, 81), (5, 76)))]
for t, m in TUNE: put(V, bell(m, 1.8), t, .12, .2 if int(t) % 2 else -.2)
for t, (c, r), d in ((S4, D, 2.4), (S4 + 2, GM, 1.4), (S4 + 3, AC, 1.4), (S4 + 4, D, 2.2)): put(P, filt(pad(c + [c[2] + 12], d), 2700), t, .82); put(B, bass(r + (12 if t == S4 + 4 else 0), d - .5), t, .42)
for i in range(16): c = (D if i < 8 else GM if i < 12 else AC)[0]; put(A, pluck(c[2 + i % 3] + 12, .9, .8), S4 + i * .25, .15 * (1 - i / 36), .5 * (-1) ** i)
for i, m in enumerate((62, 69, 74, 78, 81, 86)): put(V, bell(m, 2.0), S4 + 4 + i * .055, .12, -.5 + i * .2)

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
if CUT == "result":
    won(.16)
for t in (S2 - .35, S3 - .35): put(FX, whoosh(1.0, 260, 4600, .42), t, .55)
put(FX, boom(), S2, .4); put(FX, popfx(520), S2 + .35, .2, -.3)
for i in range(4): put(FX, whoosh(.4, 400, 3600, .6), S3 + .2 + i * .22, .16); put(FX, popfx(520 + 80 * i), S3 + .75 + i * .22, .26, -.3 + .2 * i)
for i in range(2): put(FX, popfx(900 + 120 * i), S3 + 3.99 + i * .5, .2, .3); put(FX, ding(81 + 5 * i, d=.9), S3 + 4.02 + i * .5, .12, .3)
put(FX, rise(1.4), S4 - 1.4, .24); put(FX, boom(), S4, .7); put(FX, shimmer(), S4 + .8, .6)
for i in range(4): put(FX, popfx(420 + 70 * i, 1.35, .14), S4 + .4 + i * .1, .16, -.45 + .3 * i)
put(FX, popfx(520), S4 + 2.55, .32); put(FX, ding(81, 86, d=1.2), S4 + 2.59, .22)
for t in (1.6,): put(FX, whoosh(.9, 1800, 9000, .45), t, .09)  # light sweeps

# ---- voice
VO = times(CUT)
wav = lambda k: f"audio/{k}.wav" if "/" in k else f"audio/voice/{k}.wav"
vo = np.zeros(N)
for k, t in VO.items():
    x, r = sf.read(wav(k)); x = resample_poly(x, SR // 1000, r // 1000); i = int(t * SR); vo[i:i + len(x)] += x / np.sqrt(np.mean(x[np.abs(x) > .02] ** 2)) * .12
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
mix = filt(mix, 28, "high"); mix *= curve([(0, 1), (DUR - .8, 1), (DUR, 0)])[:, None]
mix = np.tanh(mix / np.abs(mix).max() * 1.2); mix *= .84 / np.abs(mix).max()
# master: a fixed gain to -14 LUFS into a limiter, so nothing pumps
import os, re, subprocess, tempfile
PRE = os.path.join(tempfile.mkdtemp(), "premaster.wav"); sf.write(PRE, mix, SR, subtype="PCM_24")
def loud(f): return float(re.findall(r"I:\s+(-?[\d.]+) LUFS", subprocess.run(["ffmpeg", "-hide_banner", "-i", f, "-af", "ebur128", "-f", "null", "-"], capture_output=True, text=True).stderr)[-1])
g = -14 - loud(PRE)
for _ in range(3):
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", PRE, "-af", f"volume={g:.2f}dB,aresample=192000,alimiter=limit=0.84:attack=3:release=60:level=false,aresample={SR}", "-c:a", "pcm_s16le", OUT], check=True); g += -14 - loud(OUT)
print("mix", loud(OUT), "LUFS")
for k, t in VO.items():  # how far the voice stands above everything else, line by line
    q = slice(int(t * SR), int((t + sf.info(wav(k)).duration) * SR)); db = lambda x: 20 * np.log10(np.sqrt(np.mean(x[q] ** 2)) + 1e-9); print(k, "voice over the rest", round(db(v2 * 1.75) - db(music * .47 + fx * .85), 1), "dB")
