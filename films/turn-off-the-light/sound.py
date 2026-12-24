"""The soundtrack, scored to cues.json: piano, strings, plucks, percussion, effects and the narration.

  python sound.py <piano-samples-dir> <narration-dir> <out.wav>

Piano: Salamander samples (npm @audio-samples/piano-velocity4 and 7). Other instruments: MuseScore General through
FluidSynth. Everything else is synthesised here. 96 BPM in D major, so a beat is 0.625 s and cues sit on the grid.
"""
import json, subprocess, sys, tempfile, os
from pathlib import Path
import mido, numpy as np, soundfile as sf
from scipy.signal import butter, sosfilt, sosfiltfilt, fftconvolve, resample_poly

SR = 48000
here = Path(__file__).parent
C = json.loads((here / "cues.json").read_text()); EV, VO, DUR = C["ev"], C["vo"], C["duration"]
N = int(DUR * SR); B = 60 / C["bpm"]
rng = np.random.default_rng(5)
SAMPLES, VOICE, OUT = map(Path, sys.argv[1:4])
SF3 = "/usr/share/sounds/sf3/MuseScore_General_Full.sf3"

def filt(x, kind, f, order=2): return sosfilt(butter(order, f, kind, fs=SR, output="sos"), x, axis=0)
def bus(): return np.zeros((N + SR * 6, 2))
def put(b, x, t, g=1.0, pan=0.0):
    if x.ndim == 1: x = np.stack([x, x], 1)
    a = (pan + 1) * np.pi / 4; i = int(t * SR)
    if i < 0: x, i = x[-i:], 0
    n = min(len(x), len(b) - i); b[i:i + n] += x[:n] * g * np.array([np.cos(a), np.sin(a)]) * 1.414
def env(n, a, d): t = np.arange(n) / SR; return np.minimum(1, t / max(a, 1e-4)) * np.exp(-t / d)
def reverb(x, secs, tone, pre=0.02):
    n = int(secs * SR); ir = rng.standard_normal((n, 2)) * np.exp(-6.9 * np.arange(n) / n)[:, None]
    ir = filt(filt(ir, "low", tone), "high", 180); ir = np.vstack([np.zeros((int(pre * SR), 2)), ir]); ir /= np.sqrt((ir ** 2).sum(0))
    return np.stack([fftconvolve(x[:, c], ir[:, c])[:len(x)] for c in (0, 1)], 1)

NAMES = {"C": 0, "D#": 3, "F#": 6, "A": 9}
bank = {}
for v in (4, 7):
    for f in SAMPLES.glob(f"*velocity{v}*/audio/*.ogg"):
        nm = f.stem.split("v")[0]; bank.setdefault(v, {})[NAMES[nm[:-1]] + 12 * (int(nm[-1]) + 1)] = f
cache = {}
def piano(b, note, t, vel=0.6, ln=4.0, v=4, bright=2600, pan=None):
    k = min(bank[v], key=lambda m: abs(m - note))
    if (v, k) not in cache:
        x, sr = sf.read(bank[v][k], always_2d=True); x = x[: sr * 9]
        cache[v, k] = resample_poly(x, SR, sr, axis=0) if sr != SR else x
    x = cache[v, k]; q = 2 ** ((note - k) / 12); idx = np.arange(0, min(len(x) - 1, int((ln + 1.2) * SR * q)), q)
    i = idx.astype(int); fr = (idx - i)[:, None]; y = x[i] * (1 - fr) + x[i + 1] * fr
    n = len(y); rel = np.ones(n); s = int(ln * SR)
    if s < n: rel[s:] = np.exp(-np.arange(n - s) / (0.28 * SR))
    y = filt(y * rel[:, None], "low", bright)
    put(b, y, t + rng.normal(0, 0.006), vel * 2.4, (note - 64) / 60 if pan is None else pan)

# ---------- Harmony: one chord a bar from the logo on ----------
D, Bm, G, A = [50, 57, 62, 66, 69, 76], [47, 54, 59, 62, 66, 73], [43, 50, 59, 62, 66, 69], [45, 52, 57, 62, 64, 71]
Em, FsM = [40, 52, 55, 59, 66, 71], [42, 54, 57, 61, 64, 69]
BAR = 4 * B
night, day, stems = bus(), bus(), {}
def midi(name, program, notes, gain=1.0, channel=0):
    """notes: (start, length, pitch, velocity). Renders one instrument by itself."""
    m = mido.MidiFile(ticks_per_beat=960); tr = mido.MidiTrack(); m.tracks.append(tr)
    tr.append(mido.MetaMessage("set_tempo", tempo=1_000_000)); tr.append(mido.Message("program_change", program=program, channel=channel))
    ev = sorted([(int(s * 960), 1, p, int(v)) for s, l, p, v in notes] + [(int((s + l) * 960), 0, p, 0) for s, l, p, v in notes]); last = 0
    for tick, isn, p, v in ev:
        tr.append(mido.Message("note_on" if isn else "note_off", note=p, velocity=v, time=tick - last, channel=channel)); last = tick
    with tempfile.TemporaryDirectory() as d:
        m.save(f"{d}/a.mid"); subprocess.run(["fluidsynth", "-ni", "-q", "-g", "0.6", "-R", "0", "-C", "0", "-r", str(SR), "-F", f"{d}/a.wav", SF3, f"{d}/a.mid"], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        x, _ = sf.read(f"{d}/a.wav", always_2d=True)
    b = bus(); n = min(len(x), len(b)); b[:n] = x[:n] * gain; stems[name] = b; return b

# Night, bars 0 to 5: a tired phrase that never quite lands
for bar, (lo, hi) in enumerate([(D, [(0.5, 78), (1.5, 76), (2.5, 69)]), (Bm, [(0.5, 74), (2, 73), (3, 66)]), (G, [(0, 71), (1.5, 69), (3, 66)]), (Em, [(0.5, 67), (1.5, 71), (2.5, 74)]), (G, [(0.5, 71), (2, 74)])]):
    t = bar * BAR + (0.35 if bar == 0 else 0)
    for i, n in enumerate(lo[:3]): piano(night, n, t + i * 0.055, 0.42, 3.2, 4, 1500)
    for b, n in hi: piano(night, n, bar * BAR + b * B, 0.46, 2.6, 4, 2100)
for i, n in enumerate([45, 57, 62, 64, 69, 76]): piano(night, n, 12.5 + i * B / 4, 0.4 + i * 0.03, 1.6, 4, 2200 + i * 200)

# The logo: everything lands together, then the motif (D, A, B, F#) that comes back at the end
MOTIF = [(0, 74), (0.75, 81), (1.5, 83), (2, 78)]
hit = EV["hit"]
for i, n in enumerate([26, 38, 50, 57, 62, 66, 69, 74, 78]): piano(day, n, hit + i * 0.007, 0.66, 5, 7, 7000)
for b, n in MOTIF: piano(day, n, hit + BAR * 0.5 + b * B, 0.62, 2.4, 7, 6000); piano(day, n - 12, hit + BAR * 0.5 + b * B, 0.35, 2.4, 7, 5000)
for b, n in [(0, 74), (0.75, 76), (1.5, 78), (2, 81)]: piano(day, n, hit + BAR * 1.5 + b * B, 0.55, 2.4, 7, 6000)

# The day: bars counted from the logo. None marks where the music stops because Selestial does.
G0 = hit + BAR * 2.5                      # 21.25, the first bar of the groove
prog = [D, Bm, G, A, D, Bm, G, A, D, FsM, G, A, Bm, G]          # 21.25 to 56.25
bump, back = EV["bump"], EV["dial"]
plucks, pizz, bassn, strings, bells = [], [], [], [], []
kicks, snaps, shakes = [], [], []
for i, ch in enumerate(prog):
    t0 = G0 + i * BAR
    strings += [(t0, BAR * 0.98, n, 44 + min(i, 8) * 2) for n in ch[2:5]] if not (bump - 0.1 < t0 < back - 0.1) else []
    for s in range(16):
        t = t0 + s * B / 4
        if bump - 0.02 < t < back - 0.02: continue
        tone = ch[2:] + [ch[2] + 12, ch[3] + 12]
        if i >= 1 and s % 2 == 0 or (i >= 5 and s % 4 == 3): plucks.append((t, 0.3, tone[[0, 2, 1, 3, 2, 4, 3, 5, 0, 3, 1, 4, 2, 5, 3, 4][s] % len(tone)] + (12 if i >= 9 and s % 8 == 4 else 0), 62 + 16 * (s % 4 == 0) + rng.integers(-6, 6)))
        if s in (0, 6, 10): bassn.append((t, 0.5, ch[0] if ch[0] < 48 else ch[0] - 12, 82 if s == 0 else 66))
        if s in (0, 10) and i >= 1: kicks.append((t, 1 if s == 0 else 0.65))
        if s in (4, 12) and i >= 3: snaps.append(t)
        if i >= 2: shakes.append((t, 1 if s % 4 == 2 else 0.45))
        if s in (0, 6, 12) and i >= 4: pizz.append((t, 0.3, ch[3] + 12 if s else ch[4], 70))
    if not (bump - 1 < t0 < back - 0.1):
        for n in (ch[1], ch[3]): piano(day, n, t0, 0.34, 2.3, 7, 3800)
# Call and answer on top of the groove: the motif, half-hidden
for i in (3, 7, 11): 
    for b, n in MOTIF: bells.append((G0 + i * BAR + BAR / 2 + b * B * 0.5, 0.6, n + 12, 58))
# Into the stop: the bar climbs, then nothing but one held note until the owner answers
for s in range(8): 
    t = bump - 8 * B / 4 + s * B / 4; plucks.append((t, 0.2, [69, 71, 73, 74, 76, 78, 81, 83][s], 72 + s * 5))
for n in (57, 64): strings.append((bump + 0.35, back - bump - 0.45, n, 30))

# Dusk: strings open up under the orbit
for i, ch in enumerate([D, G, A]):
    t0 = 56.25 + i * BAR * (1 if i < 2 else 1); L = BAR if i < 2 else BAR * 0.5 + 0.6
    strings += [(t0, L, n, 66) for n in ch[1:]]; bassn.append((t0, L * 0.9, ch[0] if ch[0] < 48 else ch[0] - 12, 84)); kicks.append((t0, 0.9))
    for n in ch[:3]: piano(day, n, t0, 0.5, 2.6, 7, 5000)
    for s in range(16 if i < 2 else 4): plucks.append((t0 + s * B / 4, 0.4, (ch[2:] + [ch[3] + 12, ch[4] + 12])[s % 6], 60)); shakes.append((t0 + s * B / 4, 0.4))
for b, n in MOTIF: bells.append((56.25 + BAR + b * B, 1, n + 12, 70)); piano(day, n, 56.25 + BAR + b * B, 0.6, 2, 7, 6000)

# The next night: the same phrase as the opening, and this time it comes home
for bar, (lo, hi) in enumerate([(D, [(0.5, 78), (1.5, 76), (2.5, 69)]), (G, [(0, 71), (1.5, 74), (3, 73)])]):
    for i, n in enumerate(lo[:3]): piano(night, n, 62.5 + bar * BAR + i * 0.055, 0.42, 3.0, 4, 1600)
    for b, n in hi: piano(night, n, 62.5 + bar * BAR + b * B, 0.48, 2.4, 4, 2300)
for i, n in enumerate([38, 50, 57, 62]): piano(night, n, 67.5 + i * 0.05, 0.34, 0.85, 4, 1500)

# End card
end = EV["end"]
for i, n in enumerate([38, 50, 57, 62, 66]): piano(day, n, end + i * 0.02, 0.6, 4.5, 7, 5000)
for b, n in MOTIF: piano(day, n, end + (b + 1) * B, 0.6, 2.4, 7, 5600); bells.append((end + (b + 1) * B, 1, n + 12, 56))
for t0, ch in [(end, D), (end + BAR * 0.75, G), (end + BAR * 1.25, A), (end + BAR * 1.75, D)]:
    strings += [(t0, BAR * (0.72 if t0 == end else 0.5) if ch is not D or t0 == end else 3.0, n, 56) for n in ch[1:5]]; bassn.append((t0, 1.4, ch[0] if ch[0] < 48 else ch[0] - 12, 70))
for i, n in enumerate([38, 50, 57, 62, 66, 69, 74, 81, 86]): piano(day, n, end + BAR * 1.75 + i * 0.045, 0.55, 5, 7, 5600)
strings += [(hit, BAR * 1.45, n, 78) for n in (50, 57, 62, 66, 69, 74)] + [(hit + BAR * 1.5, BAR, n, 64) for n in (43, 59, 62, 66, 71)]; bassn += [(hit, 2.2, 38, 92), (hit + BAR * 1.5, 2.2, 43, 84)]

midi("strings", 48, strings, 1.0); midi("slow", 49, [(max(0, s - 0.12), l, p, v * 0.8) for s, l, p, v in strings], 0.8)
midi("harp", 46, plucks, 1.25); midi("marimba", 12, plucks, 0.8); midi("pizz", 45, pizz, 0.8); midi("bass", 32, bassn, 1.0); midi("bells", 8, bells, 1.0); midi("glock", 9, bells, 0.3)
nightpad = midi("pad", 89, [(0, 5, n, 40) for n in (50, 57, 66)] + [(5, 5, n, 40) for n in (55, 59, 66)] + [(10, 3.4, n, 44) for n in (52, 59, 64)] + [(62.3, 2.7, n, 40) for n in (50, 57, 66)] + [(65, 3.2, n, 38) for n in (55, 62, 66)], 0.5)

drums = bus()
def kick(g):
    n = int(0.34 * SR); t = np.arange(n) / SR; return np.sin(2 * np.pi * (50 * t + 62 * 0.03 * (1 - np.exp(-t / 0.03)))) * env(n, 0.002, 0.09) * g
def noise(sec): return rng.standard_normal(int(sec * SR))
for t, g in kicks: put(drums, kick(0.42 * g), t)
for t in snaps:
    x = filt(filt(noise(0.2), "high", 1100), "low", 5200) * env(int(0.2 * SR), 0.001, 0.028); x[int(0.011 * SR):] += 0.6 * x[:-int(0.011 * SR)]; put(drums, x, t, 0.15, 0.12)
for t, g in shakes: put(drums, filt(noise(0.09), "high", 6500) * env(int(0.09 * SR), 0.012, 0.018), t + rng.normal(0, 0.003), 0.045 * g, -0.3)

# ---------- Effects ----------
fx = bus(); amb = bus(); T = lambda s: np.arange(int(s * SR)) / SR
def tone(f, d, a=0.003, sec=None): t = T(sec or d * 6); return np.sin(2 * np.pi * f * t) * env(len(t), a, d)
def bell(f, d=0.5): return tone(f, d) + 0.35 * tone(f * 2.01, d * 0.6, sec=d * 6) + 0.14 * tone(f * 3.9, d * 0.25, sec=d * 6)
def pop(f=520, g=1.0): t = T(0.16); return np.sin(2 * np.pi * np.cumsum(f * (1 + 0.9 * np.exp(-t / 0.014))) / SR) * env(len(t), 0.002, 0.03) * g
def whoosh(sec, lo, hi, peak=0.55):
    n = int(sec * SR); x = noise(sec); out = np.zeros(n); p = np.arange(n) / n; k = 12
    for i in range(k):
        f = lo * (hi / lo) ** (i / (k - 1)); out += filt(x, "band", [f * 0.82, f * 1.2]) * np.exp(-((p - (0.15 + 0.7 * i / (k - 1))) ** 2) / 0.018)
    return out * np.where(p < peak, (p / peak) ** 1.6, ((1 - p) / (1 - peak)) ** 1.6)
def buzz():
    t = T(0.62); g = ((t < 0.22) | ((t > 0.32) & (t < 0.54))).astype(float); g = np.convolve(g, np.ones(480) / 480, "same")
    return filt(np.sign(np.sin(2 * np.pi * 152 * t)) * 0.5 + np.sin(2 * np.pi * 304 * t) * 0.4, "low", 900) * g
for t in (1.7, 3.0, 4.2): put(fx, buzz(), t, 0.02); put(fx, pop(900), t, 0.05, 0.2)
put(fx, whoosh(2.6, 160, 900, 0.8), 5.1, 0.16)
for i, k in enumerate(("msg1", "msg2", "msg3")): put(fx, buzz(), EV[k], 0.12, -0.3); put(fx, pop(520 + i * 70), EV[k] + 0.03, 0.2, 0.1); put(fx, bell([1174.7, 987.8, 880][i], 0.3), EV[k] + 0.03, 0.06, 0.15)
for i in range(3): put(fx, whoosh(0.95, 300, 2600, 0.7), EV["lift"] + i * 0.1, 0.12, [-0.5, 0.5, 0][i])
rise = whoosh(1.6, 300, 7000, 0.96); put(fx, rise, hit - 1.56, 0.2)
t = T(1.5); put(fx, sum(np.sin(2 * np.pi * np.cumsum(f * 2 ** (t / 1.5)) / SR) for f in (293.7, 440, 587.3)) * (t / 1.5) ** 3, hit - 1.5, 0.035)
t = T(2.6); put(fx, np.sin(2 * np.pi * (38 * t + 1.6 * (1 - np.exp(-t / 0.09)))) * env(len(t), 0.004, 0.5), hit, 0.32)
put(fx, filt(noise(2.4), "high", 3500) * env(int(2.4 * SR), 0.002, 0.5), hit, 0.05)
for i, f in enumerate((1174.7, 1480, 1760, 2349.3, 2960, 3520)): put(fx, bell(f, 0.9), hit + 0.03 + i * 0.07, 0.035, (-1) ** i * 0.6)
put(fx, whoosh(2.4, 200, 2200), EV["sunrise"] - 0.1, 0.11)
for i in range(9):  # Morning birds
    t = T(0.13); f = 3100 + rng.random() * 1500; b0 = 21.9 + rng.random() * 3.6
    for j in range(rng.integers(2, 5)): put(fx, np.sin(2 * np.pi * np.cumsum(f + 700 * np.sin(np.pi * t / 0.13)) / SR) * np.sin(np.pi * t / 0.13) ** 2, b0 + j * 0.15, 0.008, rng.uniform(-0.9, 0.9))
scale = [587.3, 740, 880, 1174.7]
for c, k in enumerate(("free", "cleared", "ontime")):
    for i in range(3): put(fx, tone(scale[c] * 2 if not (c == 2 and i == 2) else 311, 0.05) , EV[k] + i * 0.1, 0.06, -0.1 + 0.2 * i); put(fx, pop(1500), EV[k] + i * 0.1, 0.025)
put(fx, whoosh(0.8, 500, 3600), EV["offer"] - 0.35, 0.13, 0.3); put(fx, buzz(), EV["offer"] + 0.5, 0.05, 0.4)
def tap(at, g=1): put(fx, filt(noise(0.03), "band", [900, 4200]) * env(int(0.03 * SR), 0.0005, 0.005), at, 0.3 * g); put(fx, tone(180, 0.018), at, 0.14 * g)
def win(at, g=1):
    for i, f in enumerate((587.3, 880, 1174.7)): put(fx, bell(f, 0.55), at + i * 0.075, 0.07 * g, -0.2 + i * 0.2)
tap(EV["accept"]); put(fx, pop(700), EV["accept"] + 0.02, 0.12); win(EV["covered"])
for k in ("pan2", "pan3"): put(fx, whoosh(1.5, 180, 1500), EV[k] - 0.1, 0.17)
for i, k in enumerate(("row1", "row2", "row3")): put(fx, whoosh(0.4, 900, 4200), EV[k] - 0.34, 0.05); put(fx, pop(500 + i * 110), EV[k], 0.13)
for i in range(14): tap(EV["row1"] + i * 0.085, 0.10)
put(fx, bell(880, 0.5), EV["total"], 0.08); put(fx, bell(1318.5, 0.5), EV["total"] + 0.06, 0.05)
for i in range(2): put(fx, pop(640 + i * 120), EV["times"] + i * 0.14, 0.12)
tap(EV["booked"] - 0.04, 0.8); win(EV["booked"] + 0.02)
put(fx, pop(560), 44.35, 0.15); put(fx, pop(760), 45.12, 0.12)
def thud(g): t = T(0.5); return (np.sin(2 * np.pi * (62 * t + 1.2 * (1 - np.exp(-t / 0.02)))) * env(len(t), 0.001, 0.1) + 0.35 * filt(noise(0.5), "low", 900) * env(len(t), 0.001, 0.03)) * g
put(fx, thud(0.5), EV["gate"] + 0.06); t = T(0.8); put(fx, np.sin(2 * np.pi * np.cumsum(180 + 420 * (t / 0.8) ** 2) / SR) * (t / 0.8) ** 1.5, EV["bump"] - 0.8, 0.045)
put(fx, thud(0.45), EV["bump"]); put(fx, bell(196, 0.4), EV["bump"], 0.06)
put(fx, whoosh(0.7, 300, 1500), EV["ask"] - 0.2, 0.09); put(fx, bell(880, 0.45), EV["ask"] + 0.12, 0.08); put(fx, bell(1174.7, 0.45), EV["ask"] + 0.27, 0.08)
hold = EV["approved"] - EV["hold"]; t = T(hold); put(fx, (np.sin(2 * np.pi * np.cumsum(293.7 * 2 ** (t / hold)) / SR) + 0.4 * np.sin(2 * np.pi * np.cumsum(440 * 2 ** (t / hold)) / SR)) * (0.25 + 0.75 * t / hold) * np.minimum(1, t / 0.03) * np.minimum(1, (hold - t) / 0.02), EV["hold"], 0.045); tap(EV["hold"], 0.8); win(EV["approved"], 1.25)
put(fx, whoosh(0.8, 300, 2000), EV["dial"] - 0.15, 0.1)
for i in range(4): tap(53.75 + i * 0.3125 + 0.08, 0.7); put(fx, tone([1174.7, 880, 587.3, 587.3][i], 0.06), 53.75 + i * 0.3125 + 0.08, 0.06)
put(fx, whoosh(2.0, 160, 1100), EV["dusk"] - 0.1, 0.13)
for i in range(8): put(fx, pop(440 * 2 ** ([0, 2, 4, 7, 9, 12, 14, 16][i] / 12)), 56.45 + i * 0.11, 0.075, -0.7 + i * 0.2)
for i in range(5): put(fx, pop(600 + i * 40), EV["ledger"] + 0.45 + i * 0.22, 0.09, 0.4)
put(fx, whoosh(2.4, 1400, 180, 0.35), EV["night"], 0.13)
for i in range(8): put(fx, bell([1174.7, 1318.5, 1480, 1760, 1975.5, 2349.3, 2637, 2960][i], 0.7), EV["night"] + 0.55 + i * 0.07, 0.022, -0.7 + i * 0.2)
put(fx, bell(587.3, 0.7), 65.12, 0.05); put(fx, bell(880, 0.7), 65.24, 0.04)
# The switch: down, and home
c = EV["click"]
for dt, f, g in ((-0.045, 2400, 0.25), (0, 1500, 0.8)): put(fx, filt(noise(0.05), "band", [f * 0.6, f * 1.8]) * env(int(0.05 * SR), 0.0004, 0.007), c + dt, g, 0.1)
put(fx, tone(240, 0.02), c, 0.25)
x = whoosh(1.2, 900, 6500, 0.9); put(fx, x, end - 1.18, 0.09, 0.2)
for i, f in enumerate((2349.3, 1760, 1480, 1174.7)): put(fx, bell(f, 1.1), end + i * 0.06, 0.035, (-1) ** i * 0.5)
t = T(2); put(fx, np.sin(2 * np.pi * (44 * t + 0.8 * (1 - np.exp(-t / 0.08)))) * env(len(t), 0.006, 0.5), end, 0.22)

# Crickets and air, outdoors at night. After the light goes off they are all that's left.
def night_air(a, b, fade_in, fade_out, g):
    n = int((b - a) * SR); t = np.arange(n) / SR; out = np.zeros((n, 2))
    for f, rate, ph, pan in ((4150, 2.1, 0.1, -0.7), (4480, 1.7, 0.4, 0.6), (3900, 2.6, 0.7, 0.1)):
        gate = ((t * rate + ph) % 1 < 0.42) * (0.5 + 0.5 * np.sin(2 * np.pi * 31 * t)) ** 2; x = np.sin(2 * np.pi * f * t + 0.5 * np.sin(2 * np.pi * 7 * t)) * gate
        q = (pan + 1) * np.pi / 4; out += x[:, None] * np.array([np.cos(q), np.sin(q)]) * 0.012
    out += filt(filt(rng.standard_normal((n, 2)), "low", 420), "high", 90) * 0.035
    e = np.clip(t / fade_in, 0, 1) * np.clip((b - a - t) / fade_out, 0, 1); put(amb, out * e[:, None], a, g)
night_air(0, 7.4, 1.2, 1.2, 1.0); night_air(62.4, 78, 2.0, 2.5, 1.0)

# ---------- Narration ----------
vo = bus(); spans = []
for k, at in VO.items():
    x, sr = sf.read(VOICE / f"{k}.wav"); x = resample_poly(x, SR, sr); f = int(0.012 * SR); x[:f] *= np.linspace(0, 1, f); x[-f:] *= np.linspace(1, 0, f)
    x /= np.sqrt(np.mean(x[np.abs(x) > 0.02] ** 2)) / 0.11; put(vo, x, at); spans.append((at, at + len(x) / SR))
v = filt(vo[:, 0] / 1.0, "high", 75)
v = v + 0.35 * filt(v, "high", 4200, 1) - 0.18 * sosfilt(butter(1, [220, 420], "band", fs=SR, output="sos"), v)
e = np.sqrt(np.maximum(1e-9, sosfiltfilt(butter(1, 14, "low", fs=SR, output="sos"), v ** 2))); v *= np.minimum(1, (np.maximum(e, 1e-5) / 0.09) ** -0.42)
vo = np.stack([v, v], 1); vo = vo + reverb(vo, 0.5, 5000, 0.012) * 0.055

# ---------- Mix ----------
S = stems; ts = np.arange(len(night)) / SR
st = filt(S["strings"] * 0.5 + S["slow"] * 0.6, "low", 5200)
music = night * 0.72 + filt(S["pad"], "low", 1500) * 0.6 + day * 0.64 + st * 0.74 + filt(S["harp"] * 0.95 + S["marimba"] * 0.66, "high", 160) + S["pizz"] * 0.46 + filt(S["bass"], "low", 900) * 0.72 + S["bells"] * 0.3 + S["glock"] * 0.18 + drums * 1.15
# The stop: whatever is ringing is cut short, so the silence is a decision
cut = np.interp(ts, [bump - 0.01, bump + 0.09, back - 0.06, back - 0.01], [1, 0.0, 0.0, 1]); held = st * (1 - cut)[:, None] * 0.75
music = music * cut[:, None] + held
music *= np.interp(ts, [EV["click"] - 0.02, EV["click"] + 0.05, end - 0.3, end - 0.25], [1, 0.12, 0.12, 1])[:, None]
wet = reverb(music, 2.6, 4200) * 0.3 + reverb(night, 3.6, 2600) * 0.26
duck = np.ones(len(ts))
for a, b in spans:
    d = 0.36 if a == VO["3a"] else 0.48
    duck = np.minimum(duck, np.interp(ts, [a - 0.18, a + 0.06, b - 0.05, b + 0.4], [1, d, d, 1]))
fxw = fx + reverb(fx, 1.8, 5200) * 0.3
mix = (music + wet) * duck[:, None] * 0.92 + fxw * (0.55 + 0.45 * duck[:, None]) * 0.9 + amb + vo * 1.28
mix = filt(mix, "high", 28)[:N]
import pyloudnorm
mix *= 10 ** ((-15.0 - pyloudnorm.Meter(SR).integrated_loudness(mix)) / 20)
# A gentle look-ahead limiter at -1.2 dB
lim = 10 ** (-1.2 / 20); pk = np.max(np.abs(resample_poly(mix, 1, 1)), 1); w = int(0.004 * SR)
from scipy.ndimage import maximum_filter1d, uniform_filter1d
g = np.minimum(1, lim / np.maximum(maximum_filter1d(pk, 2 * w), 1e-9)); g = uniform_filter1d(g, w); mix = np.clip(mix * g[:, None], -lim, lim)
f = np.interp(np.arange(N) / SR, [0, 0.15, DUR - 1.2, DUR - 0.05], [0, 1, 1, 0]); mix *= f[:, None]
sf.write(OUT, mix, SR, subtype="PCM_24")
for name, x in (("voice", vo * 1.28), ("music", (music + wet) * duck[:, None] * 0.92), ("fx", fxw)): sf.write(OUT.with_name(f"stem-{name}.wav"), x[:N], SR)
print("loudness", round(pyloudnorm.Meter(SR).integrated_loudness(mix), 1), "LUFS; peak", round(20 * np.log10(np.abs(mix).max()), 2), "dB; most limiting", round(20 * np.log10(g.min()), 1), "dB")
