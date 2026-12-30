"""Instruments, sound effects and mastering shared by the films. Everything is synthesised; there are no samples.

A film's score.py calls start(seconds), fills buses with put(), and ends with master().
"""
import os, re, subprocess, numpy as np, soundfile as sf
from scipy.signal import butter, sosfilt, sosfiltfilt, fftconvolve, resample_poly
SR = 48000; N = 0; rng = np.random.default_rng(4)
def start(seconds):
    global N
    N = int(SR * seconds); return N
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

# ---- sound effects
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

# ---- space, voice and mastering
def ir(d, br): n = int(d * SR); k = np.arange(n) / SR; x = rng.standard_normal((n, 2)) * np.exp(-k * 6.9 / d)[:, None]; x = filt(filt(x, br), 220, "high"); return x / np.sqrt((x ** 2).sum(0))
def wet(x, i): return np.stack([fftconvolve(x[:, c], i[:, c])[:N] for c in (0, 1)], 1)
def delay(x, t, fb=.36, n=4):
    out = np.zeros_like(x)
    for i in range(1, n + 1): k = int(t * i * SR); out[k:] += (x[:-k] if i % 2 else x[:-k, ::-1]) * fb ** i
    return out
def loud(f): return float(re.findall(r"I:\s+(-?[\d.]+) LUFS", subprocess.run(["ffmpeg", "-hide_banner", "-i", f, "-af", "ebur128", "-f", "null", "-"], capture_output=True, text=True).stderr)[-1])
def voice(lines, folder="audio/voice"):
    """Lines {name: second} at one level, warmed and gently levelled."""
    vo = np.zeros(N)
    for k, t in lines.items():
        x, r = sf.read(f"{folder}/{k}.wav"); x = resample_poly(x, SR // 1000, r // 1000); i = int(t * SR); vo[i:i + len(x)] += x / np.sqrt(np.mean(x[np.abs(x) > .02] ** 2)) * .12
    vo = filt(vo, 85, "high"); vo = vo + .22 * filt(vo, 3200, "high", 1) - .12 * filt(vo, [220, 420], "band", 1)
    lev = np.sqrt(np.maximum(filt(vo ** 2, 14, o=1), 1e-9)); return vo * np.minimum(1, (.13 / np.maximum(lev, 1e-4)) ** .5)
def talking(vo): return np.clip(sosfiltfilt(butter(1, 3.2 / (SR / 2), output="sos"), (np.sqrt(np.maximum(filt(vo ** 2, 20, o=1), 0)) > .012).astype(float)), 0, None)
def pump(times):  # sidechain from the kick
    duck = np.ones(N)
    for t in times: i = int(t * SR); k = T(.42); j = min(N, i + len(k)); duck[i:j] = np.minimum(duck[i:j], 1 - .55 * np.exp(-k * 9)[:j - i])
    return sosfiltfilt(butter(1, 60 / (SR / 2), output="sos"), duck)[:, None]
def master(mix, out="audio/mix.wav"):
    """A fixed gain to -14 LUFS into a limiter, so nothing pumps."""
    pre = f"/tmp/premaster-{os.getpid()}.wav"  # its own file, so two mixes can run at once
    mix = np.tanh(mix / np.abs(mix).max() * 1.2); mix *= .84 / np.abs(mix).max(); sf.write(pre, mix, SR, subtype="PCM_24"); g = -14 - loud(pre)
    for _ in range(3):
        subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", pre, "-af", f"volume={g:.2f}dB,aresample=192000,alimiter=limit=0.84:attack=3:release=60:level=false,aresample={SR}", "-c:a", "pcm_s16le", out], check=True); g += -14 - loud(out)
    os.remove(pre); print("mix", loud(out), "LUFS")
