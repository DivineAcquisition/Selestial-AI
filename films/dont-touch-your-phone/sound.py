"""The soundtrack for "Don't touch your phone", scored to cues.json.

  python sound.py <piano-samples-dir> <narration-dir> <out.wav>

Piano: Salamander samples (npm @audio-samples/piano-velocity4 and 7). Other instruments: MuseScore General through
FluidSynth. Everything else is synthesised here. 120 BPM in D major, so a beat is half a second and a bar is two.
"""
import json, subprocess, sys, tempfile
from pathlib import Path
import mido, numpy as np, pyloudnorm, soundfile as sf
from scipy.ndimage import maximum_filter1d, uniform_filter1d
from scipy.signal import butter, fftconvolve, resample_poly, sosfilt, sosfiltfilt

SR = 48000
C = json.loads((Path(__file__).parent / "cues.json").read_text()); EV, VO, DUR = C["ev"], C["vo"], C["duration"]
N = int(DUR * SR); B = 60 / C["bpm"]; BAR = 4 * B
rng = np.random.default_rng(11)
SAMPLES, VOICE, OUT = map(Path, sys.argv[1:4])
SF3 = "/usr/share/sounds/sf3/MuseScore_General_Full.sf3"

def filt(x, kind, f, order=2): return sosfilt(butter(order, f, kind, fs=SR, output="sos"), x, axis=0)
def bus(): return np.zeros((N + SR * 6, 2))
def put(b, x, t, g=1.0, pan=0.0):
    if x.ndim == 1: x = np.stack([x, x], 1)
    a = (pan + 1) * np.pi / 4; i = int(t * SR)
    if i < 0: x, i = x[-i:], 0
    n = min(len(x), len(b) - i); b[i:i + n] += x[:n] * g * np.array([np.cos(a), np.sin(a)]) * 1.414
def T(s): return np.arange(int(s * SR)) / SR
def env(n, a, d): t = np.arange(n) / SR; return np.minimum(1, t / max(a, 1e-4)) * np.exp(-t / d)
def noise(s): return rng.standard_normal(int(s * SR))
def reverb(x, secs, tone, pre=0.02):
    n = int(secs * SR); ir = rng.standard_normal((n, 2)) * np.exp(-6.9 * np.arange(n) / n)[:, None]
    ir = filt(filt(ir, "low", tone), "high", 180); ir = np.vstack([np.zeros((int(pre * SR), 2)), ir]); ir /= np.sqrt((ir ** 2).sum(0))
    return np.stack([fftconvolve(x[:, c], ir[:, c])[:len(x)] for c in (0, 1)], 1)

NAMES = {"C": 0, "D#": 3, "F#": 6, "A": 9}; bank, cache = {}, {}
for v in (4, 7):
    for f in SAMPLES.glob(f"*velocity{v}*/audio/*.ogg"):
        nm = f.stem.split("v")[0]; bank.setdefault(v, {})[NAMES[nm[:-1]] + 12 * (int(nm[-1]) + 1)] = f
def piano(b, note, t, vel=0.6, ln=2.0, v=7, bright=4200):
    k = min(bank[v], key=lambda m: abs(m - note))
    if (v, k) not in cache:
        x, sr = sf.read(bank[v][k], always_2d=True); x = x[: sr * 8]; cache[v, k] = resample_poly(x, SR, sr, axis=0) if sr != SR else x
    x = cache[v, k]; q = 2 ** ((note - k) / 12); idx = np.arange(0, min(len(x) - 1, int((ln + 1.2) * SR * q)), q)
    i = idx.astype(int); fr = (idx - i)[:, None]; y = x[i] * (1 - fr) + x[i + 1] * fr; rel = np.ones(len(y)); s = int(ln * SR)
    if s < len(y): rel[s:] = np.exp(-np.arange(len(y) - s) / (0.25 * SR))
    put(b, filt(y * rel[:, None], "low", bright), t + rng.normal(0, 0.004), vel * 2.4, (note - 64) / 60)

def midi(program, notes, gain=1.0):
    """notes: (start, length, pitch, velocity). Renders one instrument by itself."""
    m = mido.MidiFile(ticks_per_beat=960); tr = mido.MidiTrack(); m.tracks.append(tr)
    tr.append(mido.MetaMessage("set_tempo", tempo=1_000_000)); tr.append(mido.Message("program_change", program=program))
    ev = sorted([(int(s * 960), 1, p, int(np.clip(v, 1, 127))) for s, l, p, v in notes] + [(int((s + l) * 960), 0, p, 0) for s, l, p, v in notes]); last = 0
    for tick, on, p, v in ev: tr.append(mido.Message("note_on" if on else "note_off", note=p, velocity=v, time=tick - last)); last = tick
    with tempfile.TemporaryDirectory() as d:
        m.save(f"{d}/a.mid"); subprocess.run(["fluidsynth", "-ni", "-q", "-g", "0.6", "-R", "0", "-C", "0", "-r", str(SR), "-F", f"{d}/a.wav", SF3, f"{d}/a.mid"], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        x, _ = sf.read(f"{d}/a.wav", always_2d=True)
    b = bus(); n = min(len(x), len(b)); b[:n] = x[:n] * gain; return b

# ---------- Music ----------
D, Bm, G, A = [38, 50, 57, 62, 66, 69], [35, 47, 54, 59, 62, 66], [31, 43, 55, 59, 62, 67], [33, 45, 57, 61, 64, 69]
MOTIF = [(0, 74), (0.75, 81), (1.5, 83), (2, 78)]
keys, warm, drums = bus(), bus(), bus()
pizz, bass, harp, strings, bells, clar = [], [], [], [], [], []
def kick(t, g=1): x = T(0.32); put(drums, np.sin(2 * np.pi * (50 * x + 62 * 0.03 * (1 - np.exp(-x / 0.03)))) * env(len(x), 0.002, 0.085), t, 0.46 * g)
def clap(t, g=1):
    x = filt(filt(noise(0.2), "high", 1100), "low", 5600) * env(int(0.2 * SR), 0.001, 0.03); x[int(0.011 * SR):] += 0.6 * x[:-int(0.011 * SR)]; put(drums, x, t, 0.17 * g, 0.1)
def shake(t, g=1): put(drums, filt(noise(0.09), "high", 6500) * env(int(0.09 * SR), 0.01, 0.016), t + rng.normal(0, 0.002), 0.05 * g, -0.3)

# Dinner: a light pizzicato waltzes along until the hand comes, then climbs with it and is cut dead
for i in range(5):
    t = i * B; pizz.append((t, 0.3, [50, 57, 54, 57, 50][i], 74))
    for n in ([62, 66], [66, 69], [62, 66], [66, 69], [67, 71])[i]: pizz.append((t + B / 2, 0.25, n, 58))
for i in range(12): harp.append((EV["reach"] + i * B / 4, 0.16, 62 + i, 54 + i * 5)); pizz.append((EV["reach"] + i * B / 4, 0.14, 50 + i, 50 + i * 5))
for i, n in enumerate((57, 54, 50)): pizz.append((EV["leave"] + 0.02 + i * 0.125, 0.18, n, 82)) # the hand slinks off

def groove(t0, ch, full=1.0, drum=True, step=0):
    tone = ch[2:] + [ch[2] + 12, ch[3] + 12]
    for s in range(16):
        t = t0 + s * B / 4
        if s % 2 == 0 or (full > 0.8 and s % 4 == 3): harp.append((t, 0.22, tone[[0, 2, 1, 3, 2, 4, 3, 5, 0, 3, 1, 4, 2, 5, 3, 4][s] % len(tone)] + step, 60 + 18 * (s % 4 == 0) + rng.integers(-5, 6)))
        if s in (0, 3, 6, 10, 14): bass.append((t, 0.22 if s else 0.4, ch[1] - (12 if ch[1] > 47 else 0) + (12 if s == 14 else 0), 96 if s == 0 else 78))
        if drum:
            if s in (0, 7, 8) or (full > 0.8 and s == 14): kick(t, 1 if s in (0, 8) else 0.55)
            if s in (4, 12): clap(t, full)
            shake(t, (1 if s % 4 == 2 else 0.45) * full)
        if full > 0.8 and s in (0, 6, 12): pizz.append((t, 0.2, ch[3] + 12, 66))
    strings.extend((t0, BAR * 0.96, n, 46 + 14 * full) for n in ch[2:5])
    for n in (ch[1], ch[3]): piano(keys, n + (12 if n < 45 else 0), t0, 0.32, 1.7)

L = EV["land"]                                       # 5.0: the groove drops as the town fills the frame
for i, (ch, full) in enumerate([(D, 0.6), (Bm, 0.8), (G, 0.8)]): groove(L + i * BAR, ch, full)      # 5 to 11
# Luis: half a bar, then the floor goes when he declines
for s in range(3): t = 11 + s * B / 2; harp.append((t, 0.2, [69, 73, 76][s], 70)); kick(t, 0.6 if s else 1); bass.append((t, 0.2, 45, 84))
for i, n in enumerate((69, 68, 67)): clar.append((EV["decline"] + 0.25 + i * 0.19, 0.17 if i < 2 else 0.4, n - 12, 84))
for s in range(8): harp.append((12.5 + s * B / 8, 0.1, 69 + [0, 2, 4, 5, 7, 9, 11, 12][s], 50 + s * 7))
groove(13, G, 1.0); groove(15, A, 1.0, True)          # Priya: fuller, and rising
strings += [(15, 0.98, n, 76) for n in (57, 61, 64, 69)]
W = EV["covered"] + 0.5                               # 16.0: covered
for i, n in enumerate([26, 38, 50, 57, 62, 66, 69, 74, 78]): piano(keys, n, W + i * 0.006, 0.62, 2.6, 7, 6500)
for b, n in MOTIF: piano(keys, n, W + b * B / 1 * 0.75, 0.62, 1.4, 7, 6500); bells.append((W + b * B * 0.75, 0.8, n + 12, 78))
strings += [(W, 1.9, n, 86) for n in (50, 57, 62, 66, 74)]; bass.append((W, 1.2, 38, 104)); kick(W, 1.2); clap(W, 1.2)
for s in range(4, 16, 2): shake(W + s * B / 4, 0.7)

# Back at the table: a warm piano, slower than the town
K = EV["back"] - 0.25
for t0, lo, hi in [(18, [38, 50, 57], [(1, 78), (2, 76), (3, 74)]), (20, [43, 50, 59], [(0, 71), (1, 74), (2, 78)])]:
    for i, n in enumerate(lo): piano(warm, n, t0 + i * 0.03, 0.44, 1.9, 4, 2400)
    for b, n in hi: piano(warm, n, t0 + b * B, 0.5, 1.2, 4, 3000)
    strings += [(t0, 1.95, n, 40) for n in lo[1:] + [62, 66]]
for i, n in enumerate([38, 50, 57, 62, 66, 74, 81]): piano(warm, n, EV["clink"] + i * 0.012, 0.56, 1.6, 7, 5200)
strings += [(EV["clink"], 1.5, n, 70) for n in (57, 62, 66, 69, 74)]

# The question, then the name
Q = EV["ask"]
for i, ch in enumerate((G,)): groove(Q, ch, 0.6)
for s in range(2): kick(Q + BAR + s * B / 2, 0.8)
harp += [(Q + BAR + s * B / 4, 0.12, [69, 73, 76, 81][s], 70 + s * 8) for s in range(4)]
E = EV["logo"]
for i, n in enumerate([26, 38, 50, 57, 62, 66, 69, 74, 78]): piano(keys, n, E + i * 0.006, 0.66, 3.4, 7, 7000)
for b, n in MOTIF: piano(keys, n, E + (b + 1) * B, 0.6, 1.8, 7, 6200); bells.append((E + (b + 1) * B, 1, n + 12, 74))
for t0, ch, ln in ((E, D, 1.5), (E + 1.5, G, 0.75), (E + 2.25, A, 0.75), (E + 3, D, 1.45)):
    strings += [(t0, ln, n, 70) for n in ch[1:5]]; bass.append((t0, ln * 0.8, ch[1] - (12 if ch[1] > 47 else 0), 96)); kick(t0, 1); clap(t0 + B, 0.7)
for i, n in enumerate([38, 50, 57, 62, 66, 69, 74, 81, 86]): piano(keys, n, E + 3 + i * 0.03, 0.56, 3, 7, 5600)
for s in range(12): shake(E + s * B / 2, 0.55 if s % 2 else 0.3)

m = dict(strings=midi(48, strings), slow=midi(49, [(max(0, s - 0.08), l, p, v * 0.8) for s, l, p, v in strings], 0.8), harp=midi(46, harp, 1.1), marimba=midi(12, harp, 1.0), pizz=midi(45, pizz, 1.25), bass=midi(33, bass, 1.0), bells=midi(9, bells, 0.5), clar=midi(71, clar, 1.0))

# ---------- Effects ----------
fx, amb = bus(), bus()
def tone(f, d, a=0.003, sec=None): t = T(sec or d * 6); return np.sin(2 * np.pi * f * t) * env(len(t), a, d)
def bell(f, d=0.5): return tone(f, d) + 0.35 * tone(f * 2.01, d * 0.6, sec=d * 6) + 0.14 * tone(f * 3.9, d * 0.25, sec=d * 6)
def pop(f=520): t = T(0.16); return np.sin(2 * np.pi * np.cumsum(f * (1 + 0.9 * np.exp(-t / 0.014))) / SR) * env(len(t), 0.002, 0.03)
def whoosh(sec, lo, hi, peak=0.55):
    n = int(sec * SR); x = noise(sec); out = np.zeros(n); p = np.arange(n) / n
    for i in range(12): f = lo * (hi / lo) ** (i / 11); out += filt(x, "band", [f * 0.82, f * 1.2]) * np.exp(-((p - (0.15 + 0.7 * i / 11)) ** 2) / 0.018)
    return out * np.where(p < peak, (p / peak) ** 1.6, ((1 - p) / (1 - peak)) ** 1.6)
def buzz(sec=0.42):  # a phone shaking on wood: the motor, and the table answering
    t = T(sec); g = np.minimum(1, t / 0.02) * np.minimum(1, (sec - t) / 0.04); x = np.sign(np.sin(2 * np.pi * 158 * t)) * 0.5 + np.sin(2 * np.pi * 316 * t) * 0.4
    return (filt(x, "low", 1100) + 0.5 * filt(noise(sec) * (np.sin(2 * np.pi * 158 * t) > 0.6), "band", [500, 2600])) * g
def tap(at, g=1): put(fx, filt(noise(0.03), "band", [900, 4200]) * env(int(0.03 * SR), 0.0005, 0.005), at, 0.34 * g); put(fx, tone(180, 0.018), at, 0.16 * g)
def win(at, g=1):
    for i, f in enumerate((587.3, 880, 1174.7)): put(fx, bell(f, 0.5), at + i * 0.07, 0.07 * g, -0.2 + i * 0.2)
def ping(at, g=1): put(fx, bell(1174.7, 0.35), at, 0.09 * g); put(fx, bell(1760, 0.4), at + 0.09, 0.08 * g)
def cutlery(at, g, pan):
    for f, d, a in ((2870, 0.09, 1), (4310, 0.06, 0.7), (6120, 0.04, 0.5)): put(fx, tone(f * rng.uniform(0.97, 1.03), d), at, 0.02 * a * g, pan)
def glass(at, g, f0, pan):
    for r, d, a in ((1, 0.9, 1), (2.32, 0.6, 0.7), (4.25, 0.32, 0.45), (6.63, 0.16, 0.3)): put(fx, tone(f0 * r, d, 0.0008), at, 0.085 * a * g, pan)
    put(fx, filt(noise(0.02), "high", 4000) * env(int(0.02 * SR), 0.0003, 0.003), at, 0.16 * g, pan)

put(fx, buzz(0.3), 0.0, 0.3); put(fx, buzz(), 0.62, 0.11); ping(EV["buzz"] + 0.02, 0.7)
put(fx, whoosh(1.5, 180, 1000, 0.85), EV["reach"], 0.13, 0.3)
t = T(0.4); put(fx, np.sin(2 * np.pi * (70 * t + 1.4 * (1 - np.exp(-t / 0.02)))) * env(len(t), 0.001, 0.09) + 0.3 * filt(noise(0.4), "low", 1200) * env(len(t), 0.001, 0.02), EV["stop"], 0.5)
put(fx, whoosh(0.6, 700, 200, 0.4), EV["leave"], 0.1, 0.4)
put(fx, whoosh(1.15, 220, 5200, 0.88), EV["dive"] - 0.1, 0.17); t = T(1.0); put(fx, sum(np.sin(2 * np.pi * np.cumsum(f * 2 ** t) / SR) for f in (293.7, 440)) * t ** 3, EV["dive"], 0.04)
t = T(1.6); put(fx, np.sin(2 * np.pi * (40 * t + 1.5 * (1 - np.exp(-t / 0.08)))) * env(len(t), 0.003, 0.35), L, 0.3)
for i in range(4): put(fx, pop(480 + 70 * i), 6.02 + i * 0.14, 0.13, -0.4 + 0.27 * i)
for k in ("free", "cleared"):
    put(fx, whoosh(0.9, 500, 2600, 0.3), EV[k] - 0.05, 0.07)
    for i in range(4): bad = (k == "free" and i == 2) or (k == "cleared" and i == 3); put(fx, tone(311 if bad else 1174.7 * (1 if k == "free" else 1.335), 0.06), EV[k] + i * 0.07 + 0.02, 0.06, -0.4 + 0.27 * i)
for k, o, pan in (("toLuis", "offer1", -0.4), ("toPriya", "offer2", 0.4)): put(fx, whoosh(0.7, 400, 4200, 0.7), EV[k] - 0.08, 0.17, pan); put(fx, buzz(0.2), EV[o], 0.12, pan); put(fx, pop(640), EV[o] + 0.03, 0.16, pan)
tap(EV["decline"]); put(fx, tone(196, 0.12), EV["decline"] + 0.08, 0.12); put(fx, tone(185, 0.14), EV["decline"] + 0.2, 0.12)
tap(EV["accept"]); put(fx, pop(760), EV["accept"] + 0.02, 0.15); win(EV["accept"] + 0.06, 0.7)
put(fx, whoosh(0.7, 500, 5000, 0.8), EV["covered"] - 0.1, 0.13); win(W, 1.3)
for i, f in enumerate((1174.7, 1480, 1760, 2349.3, 2960)): put(fx, bell(f, 0.8), W + 0.04 + i * 0.06, 0.03, (-1) ** i * 0.6)
put(fx, whoosh(1.1, 3600, 220, 0.4), EV["out"] - 0.05, 0.19)
put(fx, buzz(0.2), EV["note"], 0.17); ping(EV["note"] + 0.02, 1.1)
put(fx, whoosh(1.4, 160, 900, 0.8), EV["arms"] + 0.05, 0.08)
c = EV["clink"]; glass(c, 1.0, 1510, -0.2); glass(c + 0.035, 0.8, 1795, 0.25); glass(c + 0.075, 0.6, 2140, 0.05)
put(fx, whoosh(1.0, 250, 4200, 0.75), EV["wipe"] - 0.12, 0.2)
for i in range(4): put(fx, pop([587.3, 740, 880, 1174.7][i]), EV["jobs"] + i * 0.25, 0.2, -0.3 + 0.2 * i)
put(fx, whoosh(0.5, 500, 7000, 0.92), E - 0.47, 0.2)
t = T(2); put(fx, np.sin(2 * np.pi * (42 * t + 1.3 * (1 - np.exp(-t / 0.08)))) * env(len(t), 0.004, 0.45), E, 0.3); put(fx, filt(noise(2), "high", 3800) * env(2 * SR, 0.002, 0.45), E, 0.045)
put(fx, pop(660), EV["cta"], 0.18); win(EV["cta"] + 0.05, 0.6)
for at, g, pan in ((0.42, 1, -0.7), (1.35, 0.8, 0.7), (1.62, 0.6, -0.5), (18.95, 0.9, 0.6), (19.3, 0.7, -0.7), (19.85, 0.8, 0.5), (20.6, 0.7, -0.6)): cutlery(at, g, pan)
def room(a, b, g):  # the hush of a dining room
    n = int((b - a) * SR); x = filt(filt(rng.standard_normal((n, 2)), "low", 380), "high", 80) * 0.05; t = np.arange(n) / SR; put(amb, x * (np.clip(t / 0.25, 0, 1) * np.clip((b - a - t) / 0.5, 0, 1))[:, None], a, g)
room(0, 4.9, 1); room(17.6, 22.9, 1)

# ---------- Narration ----------
vo, spans = bus(), []
for k, at in VO.items():
    x, sr = sf.read(VOICE / f"{k}.wav"); x = resample_poly(x, SR, sr); f = int(0.012 * SR); x[:f] *= np.linspace(0, 1, f); x[-f:] *= np.linspace(1, 0, f)
    x /= np.sqrt(np.mean(x[np.abs(x) > 0.02] ** 2)) / 0.11; put(vo, x, at); spans.append((at, at + len(x) / SR))
v = filt(vo[:, 0], "high", 75); v = v + 0.35 * filt(v, "high", 4200, 1) - 0.18 * sosfilt(butter(1, [220, 420], "band", fs=SR, output="sos"), v)
e = np.sqrt(np.maximum(1e-9, sosfiltfilt(butter(1, 14, "low", fs=SR, output="sos"), v ** 2))); v *= np.minimum(1, (np.maximum(e, 1e-5) / 0.09) ** -0.42)
vo = np.stack([v, v], 1); vo = vo + reverb(vo, 0.4, 5000, 0.012) * 0.045

# ---------- Mix ----------
ts = np.arange(len(vo)) / SR
music = keys * 0.6 + warm * 0.8 + filt(m["strings"] * 0.5 + m["slow"] * 0.55, "low", 5200) * 0.62 + filt(m["harp"] * 0.7 + m["marimba"] * 0.95, "high", 160) + m["pizz"] * 0.62 + filt(m["bass"], "low", 1100) * 0.85 + m["bells"] * 0.4 + m["clar"] * 0.6 + drums * 1.1
wet = reverb(music, 1.9, 4600) * 0.2
s = EV["stop"]  # everything stops when the hand does
gate = np.interp(ts, [s - 0.012, s + 0.012, EV["leave"] - 0.02, EV["leave"]], [1, 0, 0, 1]); tail = np.interp(ts, [s, s + 0.35, EV["leave"] - 0.02, EV["leave"]], [1, 0.0, 0.0, 1])
music = music * gate[:, None] + wet * tail[:, None]
duck = np.ones(len(ts))
for a, b in spans:
    d = 0.32 if a >= VO["5b"] or a == VO["3d"] else 0.44
    duck = np.minimum(duck, np.interp(ts, [a - 0.12, a + 0.04, b - 0.04, b + 0.25], [1, d, d, 1]))
fxw = fx + reverb(fx, 1.4, 5200) * 0.24
mix = filt(music * duck[:, None] * 0.92 + fxw * (0.55 + 0.45 * duck[:, None]) + amb + vo * 1.3, "high", 28)[:N]
mix *= 10 ** ((-14.0 - pyloudnorm.Meter(SR).integrated_loudness(mix)) / 20)
lim = 10 ** (-1.2 / 20); w = int(0.004 * SR); pk = np.abs(mix).max(1)
g = uniform_filter1d(np.minimum(1, lim / np.maximum(maximum_filter1d(pk, 2 * w), 1e-9)), w); mix = np.clip(mix * g[:, None], -lim, lim)
mix *= np.interp(np.arange(N) / SR, [0, 0.02, DUR - 0.5, DUR - 0.02], [0, 1, 1, 0])[:, None]
sf.write(OUT, mix, SR, subtype="PCM_24")
for name, x in (("voice", vo * 1.3), ("music", music * duck[:, None] * 0.92), ("fx", fxw)): sf.write(OUT.with_name(f"stem-{name}.wav"), x[:N], SR)
print("loudness", round(pyloudnorm.Meter(SR).integrated_loudness(mix), 1), "LUFS; peak", round(20 * np.log10(np.abs(mix).max()), 2), "dB; most limiting", round(20 * np.log10(g.min()), 1), "dB")
