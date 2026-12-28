"""Finishes a cleaned voice the way a studio would: python voice.py <cleaned.wav> <out.wav>
Breaths and room between phrases go down, every phrase comes to one level, the boxy low mids come out and the clear range comes up to a
close-microphone balance, then a gentle compressor, a de-esser and a limiter. 48 kHz mono in and out, the same length to the sample."""
import subprocess, sys
import numpy as np, soundfile as sf
from scipy.ndimage import gaussian_filter1d, minimum_filter1d, maximum_filter1d
from scipy.signal import firwin2, fftconvolve, welch, butter, sosfiltfilt
#: the balance of a voice close to a good microphone, in dB below its strongest band
EDGE = [80, 125, 200, 315, 500, 800, 1250, 2000, 3150, 5000, 8000, 12000, 16000]
WANT = np.array([-6, -2, -1, 0, -1, -5, -7, -8, -8, -11, -14, -22])
HOP = 480
db = lambda v: 20 * np.log10(np.maximum(v, 1e-7))
def level(x, r, width): e = np.sqrt(gaussian_filter1d(np.add.reduceat(x ** 2, np.arange(0, len(x), HOP)) / HOP, width)); return db(e)
def spread(g, n): return 10 ** (np.interp(np.arange(n), np.arange(len(g)) * HOP + HOP / 2, g) / 20)
def finish(x, r):
    x = sosfiltfilt(butter(2, 75, "high", fs=r, output="sos"), x)
    d = level(x, r, 1.5); top = np.percentile(d, 95); said = maximum_filter1d(d > top - 27, 13)  # 130 ms round each word
    x = x * spread(gaussian_filter1d(np.where(said, 0, -14.0), 3), len(x))                       # quieter between phrases, never cut dead
    v = d > top - 20; w = v.astype(float); s = 90                                                 # one level: loudness of the last and next second of speech
    near = 10 * np.log10(gaussian_filter1d(w * 10 ** (d / 10), s) / np.maximum(gaussian_filter1d(w, s), 1e-4) + 1e-9); near = np.where(gaussian_filter1d(w, s) > .02, near, np.median(near[v]))
    x = x * spread(gaussian_filter1d(np.clip(np.median(near[v]) - near, -7, 7), 20), len(x))
    f, p = welch(x, r, nperseg=8192); have = np.array([10 * np.log10(p[(f >= a) & (f < b)].sum() + 1e-14) for a, b in zip(EDGE, EDGE[1:])]); have -= have[1:5].max()
    lift = np.clip((WANT - have) * .85, -5, 7); mid = np.sqrt(np.array(EDGE[:-1]) * EDGE[1:]); lift -= lift[1:5].mean(); print("tone, dB:", " ".join(f"{int(m)}:{g:+.0f}" for m, g in zip(mid, lift)))
    grid = np.linspace(0, r / 2, 1025); g = np.interp(np.log(np.maximum(grid, 20)), np.log(mid), gaussian_filter1d(lift, .6)); g[grid > 17000] = -20
    h = firwin2(2049, grid / (r / 2), 10 ** (g / 20)); x = fftconvolve(x, h, "full")[1024:1024 + len(x)]
    return x / np.sqrt(np.mean(x[np.repeat(v, HOP)[:len(x)]] ** 2)) * 10 ** (-21 / 20)
CHAIN = "acompressor=threshold=0.14:ratio=2:attack=15:release=250:knee=6,deesser=i=0.25:m=0.4:f=0.5,alimiter=limit=0.84:level=false:attack=3:release=60:latency=1"
if __name__ == "__main__":
    x, r = sf.read(sys.argv[1]); x = x if x.ndim == 1 else x.mean(1); assert r == 48000
    y = finish(x, r); q = subprocess.run(["ffmpeg", "-v", "error", "-f", "f32le", "-ar", str(r), "-ac", "1", "-i", "-", "-af", CHAIN, "-f", "f32le", "-"], input=y.astype("<f4").tobytes(), capture_output=True, check=True).stdout
    z = np.frombuffer(q, "<f4"); z = np.pad(z, (0, max(0, len(x) - len(z))))[:len(x)]; sf.write(sys.argv[2], z, r, subtype="PCM_24")
