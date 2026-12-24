"""
The film's score and sound effects, synthesized from scratch (numpy only, no samples and nothing to license).

    node videos/intro-9pm/render.mjs --cues     writes build/cues.json from the film
    python3 videos/intro-9pm/score.py           writes build/score.wav

120 BPM in D major. The music follows the film's bars; every effect sits on a cue the film itself declares.
"""
import json
import wave
from pathlib import Path

import numpy as np

HERE = Path(__file__).parent
SR = 48000
FILM = json.loads((HERE / "build" / "cues.json").read_text())
DUR = FILM["duration"]
N = int(DUR * SR)
rng = np.random.default_rng(7)
NOTES = {"C": 0, "C#": 1, "D": 2, "E": 4, "F#": 6, "G": 7, "A": 9, "B": 11}


def hz(name):
    return 440.0 * 2 ** ((NOTES[name[:-1]] + 12 * (int(name[-1]) + 1) - 69) / 12)


def times(dur):
    return np.arange(int(dur * SR)) / SR


def ramp(t, points):
    xs, ys = zip(*points)
    return np.interp(t, xs, ys)


def pan(x, p=0.0):
    a = (p + 1) * np.pi / 4
    return np.stack([x * np.cos(a), x * np.sin(a)]) * 1.2


def bus():
    return np.zeros((2, N + SR * 8))


def put(b, at, x, gain=1.0, p=0.0):
    x = pan(x, p) if x.ndim == 1 else x
    i = int(round(at * SR))
    n = min(x.shape[1], b.shape[1] - i)
    b[:, i : i + n] += x[:, :n] * gain


def band(x, lo=None, hi=None, order=2):
    """A zero-phase filter with Butterworth slopes."""
    size = x.shape[-1] + SR // 4
    f = np.fft.rfftfreq(size, 1 / SR)
    g = np.ones_like(f)
    if hi:
        g /= np.sqrt(1 + (f / hi) ** (2 * order))
    if lo:
        g *= 1 / np.sqrt(1 + (lo / np.maximum(f, 1e-3)) ** (2 * order))
    return np.fft.irfft(np.fft.rfft(x, size) * g, size)[..., : x.shape[-1]]


def reverb(x, seconds=2.8, dark=5200, pre=0.018):
    n = int(seconds * SR)
    t = np.arange(n) / SR
    ir = rng.standard_normal((2, n)) * np.exp(-t * 6.9 / seconds) * np.minimum(1, t / 0.012)
    ir = band(ir, 180, dark, 1)
    ir /= np.sqrt((ir**2).sum(axis=1, keepdims=True))
    ir = np.pad(ir, ((0, 0), (int(pre * SR), 0)))
    size = x.shape[1] + ir.shape[1]
    return np.fft.irfft(np.fft.rfft(x, size) * np.fft.rfft(ir, size), size)[:, : x.shape[1]]


def delay(x, beat=0.375, feedback=0.42, taps=6):
    out = np.zeros_like(x)
    for k in range(1, taps):
        n = int(beat * k * SR)
        out[:, n:] += (x[::-1] if k % 2 else x)[:, :-n] * feedback**k
    return out


# ---------- Instruments ----------


def soft_env(t, dur, a, r):
    return np.minimum(1, t / a) * np.clip((dur + r - t) / r, 0, 1) ** 1.5


def pad(freq, dur, bright=1.0, a=0.5, r=1.4):
    """A warm detuned pad: a few saw partials per voice, opening slowly."""
    t = times(dur + r)
    out = np.zeros((2, t.size))
    for det, side in ((-0.0045, -0.8), (-0.0016, 0.3), (0.0018, -0.3), (0.005, 0.8)):
        f = freq * (1 + det)
        v = np.zeros(t.size)
        for k in range(1, 12):
            if f * k > 9000:
                break
            open_ = 0.35 + 0.65 * np.sin(np.pi * np.clip(t / (dur + r), 0, 1))
            v += np.sin(2 * np.pi * f * k * t + rng.uniform(0, 6.28)) / k * np.exp(-((f * k) / (1500 * bright * open_ + 250)) ** 1.1)
        out += pan(v, side)
    return out * soft_env(t, dur, a, r) * 0.09


def felt(freq, dur=2.6, vel=1.0):
    """A soft felt piano."""
    t = times(dur)
    v = np.zeros(t.size)
    for k in range(1, 9):
        fk = freq * k * np.sqrt(1 + 0.0004 * k * k)
        if fk < 9000:
            v += np.sin(2 * np.pi * fk * t) * np.exp(-t * (1.3 + 0.85 * k)) * vel**k / k**1.55
    knock = band(rng.standard_normal(t.size), 200, 900) * np.exp(-t * 70) * 0.06
    return (v + knock) * np.minimum(1, t / 0.004) * np.clip((dur - t) / 0.2, 0, 1) * 0.5


def pluck(freq, bright=1.0, dur=0.9):
    """A round marimba-like pluck."""
    t = times(dur)
    v = np.sin(2 * np.pi * freq * t + 1.1 * bright * np.exp(-t * 24) * np.sin(2 * np.pi * freq * 2 * t)) * np.exp(-t * 6.5)
    v += 0.32 * bright * np.sin(2 * np.pi * freq * 3.98 * t) * np.exp(-t * 26)
    return v * np.minimum(1, t / 0.002) * 0.42


def bell(freq, dur=3.0, vel=1.0):
    t = times(dur)
    v = sum(a * np.sin(2 * np.pi * freq * m * t) * np.exp(-t * d) for m, a, d in ((1, 1, 1.9), (2.0, 0.45, 2.8), (2.76, 0.28 * vel, 4.6), (5.4, 0.13 * vel, 8.5)))
    return v * np.minimum(1, t / 0.003) * np.clip((dur - t) / 0.3, 0, 1) * 0.28


def bass(freq, dur):
    t = times(dur + 0.08)
    v = np.sin(2 * np.pi * freq * t) + 0.34 * np.sin(4 * np.pi * freq * t) + 0.13 * np.sin(6 * np.pi * freq * t)
    return np.tanh(v * 1.15) * np.minimum(1, t / 0.012) * np.clip((dur + 0.08 - t) / 0.08, 0, 1) * np.exp(-t * 0.8) * 0.5


def kick(vel=1.0):
    t = times(0.42)
    f = 47 + 95 * np.exp(-t * 34)
    v = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t * 8.5)
    v += band(rng.standard_normal(t.size), 1500, 6000) * np.exp(-t * 260) * 0.14
    return np.tanh(v * 1.5) * vel * np.clip((0.42 - t) / 0.03, 0, 1) * 0.8


def hat(vel=1.0, dur=0.055):
    t = times(dur * 4)
    return band(rng.standard_normal(t.size), 7500, 15000) * np.exp(-t / dur * 1.9) * vel * 0.34


def clap(vel=1.0):
    t = times(0.3)
    env = sum(np.exp(-np.clip(t - d, 0, None) * 190) * (t >= d) for d in (0, 0.011, 0.022)) * 0.4 + np.exp(-t * 19) * 0.45
    return band(rng.standard_normal(t.size), 900, 6500) * env * vel * 0.34


def noise_sweep(dur, f0, f1, shape, width=0.9):
    """Noise through a moving band, by overlapping short filtered grains."""
    n = int(dur * SR)
    out = np.zeros((2, n + 4096))
    hop = 1024
    win = np.hanning(4096)
    freqs = np.fft.rfftfreq(4096, 1 / SR)
    for i in range(0, n, hop):
        p = i / n
        fc = f0 * (f1 / f0) ** p
        g = np.exp(-((np.log2(np.maximum(freqs, 1) / fc)) / width) ** 2)
        for ch in (0, 1):
            out[ch, i : i + 4096] += np.fft.irfft(np.fft.rfft(rng.standard_normal(4096)) * g) * win * shape(p)
    return out[:, :n] / 2.2


# ---------- Music ----------

pads, keys, drums, low, sub = bus(), bus(), bus(), bus(), bus()

# Night: a low fifth, a felt heartbeat, a clock.
for at, chord, dur in ((0, ("B1", "F#2", "D3"), 5.0), (4, ("G1", "D2", "B2"), 3.0), (6, ("E2", "B2", "G3"), 2.2), (8, ("F#1", "C#3", "E3"), 1.3)):
    for n in chord:
        put(pads, at, pad(hz(n), dur, 0.42, a=1.0, r=0.7), 0.95)
motif = ((0.5, "F#4"), (1.5, "D4"), (2.5, "B4"), (3.5, "F#4"), (4.5, "G4"), (5.5, "D4"), (6.0, "B4"), (6.5, "G4"), (7.0, "E4"), (7.5, "B4"), (8.0, "C#5"), (8.5, "E5"))
for at, n in motif:
    put(keys, at, felt(hz(n), 2.4, 0.75), 0.5, -0.15)
for i in range(18):
    at = i * 0.5
    put(drums, at, pluck(hz("B5"), 0.3, 0.12), 0.05 + i * 0.004, 0.4 if i % 2 else -0.4)
    if i >= 4:
        put(low, at, kick(0.5), 0.3 + 0.02 * i)
        put(low, at + 0.14, kick(0.4), 0.16 + 0.012 * i)

BARS = [("D", ("D2", "A3", "D4", "F#4", "E5")), ("A", ("C#2", "A3", "C#4", "E4", "B4")), ("Bm", ("B1", "F#3", "B3", "D4", "A4")), ("G", ("G1", "G3", "B3", "D4", "A4"))]
ARP = {"D": ("D5", "A4", "F#5", "A4", "E5", "A4", "F#5", "A5"), "A": ("C#5", "A4", "E5", "A4", "B4", "E5", "C#5", "E5"), "Bm": ("D5", "B4", "F#5", "B4", "A4", "D5", "F#5", "A5"), "G": ("D5", "B4", "G5", "B4", "A4", "D5", "B4", "G5")}


def chord_at(bar):
    return BARS[(bar - 5) % 4]


# Day: bars 5 to 26 (10s to 54s).
for bar in range(5, 27):
    at = bar * 2.0
    name, notes = chord_at(bar)
    lift = ramp(at, ((10, 1.25), (14, 0.75), (21, 0.8), (40, 0.62), (48, 1.0), (52, 1.15)))
    for n in notes[1:]:
        put(pads, at, pad(hz(n), 1.9, lift, a=0.12 if bar == 5 else 0.3, r=0.9), 0.72)
    groove = 7.5 <= bar < 26 and not 20 <= bar < 22
    if bar >= 8:
        root = hz(notes[0]) if hz(notes[0]) > 45 else hz(notes[0]) * 2
        for step, length in ((0, 0.42), (0.75, 0.2), (1.25, 0.2), (1.5, 0.4)) if groove else ((0, 1.8),):
            put(sub, at + step, bass(root, length), 0.62 if groove else 0.45)
    if bar >= 6:
        for i in range(16 if bar >= 10 else 8):
            step = 0.125 if bar >= 10 else 0.25
            n = ARP[name][i % 8]
            accent = (1.0, 0.55, 0.8, 0.55)[i % 4]
            g = ramp(at, ((12, 0.2), (15, 0.32), (21, 0.3), (40, 0.18), (44, 0.3), (52, 0.4)))
            put(keys, at + i * step, pluck(hz(n), 0.55 + 0.45 * accent, 0.8), g * accent, (-0.45, 0.35, -0.15, 0.5)[i % 4])
    if groove:
        for beat in range(4):
            put(drums, at + beat * 0.5, kick(), 0.62)
            put(drums, at + beat * 0.5 + 0.25, hat(1.0, 0.06), 0.7, 0.2)
            if bar >= 10:
                put(drums, at + beat * 0.5 + 0.125, hat(0.5, 0.03), 0.6, -0.3)
                put(drums, at + beat * 0.5 + 0.375, hat(0.6, 0.03), 0.6, -0.3)
            if beat % 2 and bar >= 9:
                put(drums, at + beat * 0.5, clap(), 0.75, 0.05)
    elif 20 <= bar < 22:
        for beat in (0, 2):
            put(drums, at + beat * 0.5, kick(0.8), 0.5)

# A simple top line for the agents at work and for Monday.
for at, n in ((21, "F#5"), (22, "E5"), (23, "D5"), (24.5, "A5"), (26, "F#5"), (27, "E5"), (28, "D5"), (29, "B4"), (31, "F#5"), (32, "A5"), (34, "B5"), (35, "A5"), (36.5, "F#5"), (37.5, "D6"), (39, "A5"), (48, "A5"), (49, "B5"), (50, "D6"), (51, "E6"), (52, "F#6")):
    put(keys, at, felt(hz(n), 2.6, 0.9), 0.36, 0.1)
for i in range(16):  # a roll into the close
    put(drums, 52 + i * 0.125, clap(0.3 + i * 0.045), 0.55)

# Close: wide chords, then home.
for at, chord, dur in ((54, ("G1", "D3", "G3", "B3", "F#4", "A4"), 2.3), (56.5, ("A1", "E3", "A3", "C#4", "E4", "B4"), 2.3), (59, ("D2", "A2", "D3", "A3", "D4", "F#4", "A4", "E5"), 3.2)):
    for n in chord:
        put(pads, at, pad(hz(n), dur, 1.15, a=0.08, r=1.7), 0.8)
    put(sub, at, bass(hz(chord[0]) * (2 if hz(chord[0]) < 48 else 1), dur), 0.7)
    put(low, at, kick(), 0.7)
for at, n in ((54.5, "B4"), (55, "D5"), (55.5, "F#5"), (56.5, "E5"), (57, "C#5"), (57.5, "E5"), (58, "A5"), (59, "F#5"), (59.25, "A5"), (59.5, "D6"), (60.5, "E6"), (61, "D6")):
    put(keys, at, felt(hz(n), 3.2, 0.95), 0.5, 0.05)

# ---------- Effects, placed by the film ----------

fx, wet = bus(), bus()
PENTA = ("D5", "E5", "F#5", "A5", "B5", "D6", "E6", "F#6")


def sfx(at, x, gain, p=0.0, send=0.35):
    put(fx, at, x, gain, p)
    put(wet, at, x, gain * send, p)


for c in FILM["cues"]:
    at, name, n = c["at"], c["name"], c.get("n", 0)
    if name == "ping":  # a phone that will not stop: two notes, tighter and higher as they pile up
        base = hz(("F#5", "D5", "B5", "G5", "E5")[n % 5])
        sfx(at, bell(base, 0.9, 0.5), 0.3, (-0.5, 0.5, 0, -0.7, 0.7)[n % 5])
        sfx(at + 0.075, bell(base * 1.335, 0.9, 0.5), 0.24, (-0.5, 0.5, 0, -0.7, 0.7)[n % 5])
    elif name == "pop":
        t = times(0.16)
        f = hz(PENTA[n % 8])
        sfx(at, np.sin(2 * np.pi * np.cumsum(f * (1 + 0.5 * np.exp(-t * 60))) / SR) * np.exp(-t * 32), 0.22, ((n % 3) - 1) * 0.5)
    elif name == "tick":
        sfx(at, pluck(hz(PENTA[(n + 2) % 8]), 0.7, 0.25), 0.2, 0.25)
    elif name == "bubble":
        t = times(0.2)
        f = (420, 380, 620, 520)[n % 4] * (1 + 0.65 * np.clip(t / 0.07, 0, 1))
        sfx(at, np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t * 24) * np.minimum(1, t / 0.004), 0.28, 0.3 if n in (1, 2) else -0.1)
    elif name == "chime":
        for k, note in enumerate((("A5", "D6"), ("D6", "F#6", "A6"), ("F#5", "A5", "D6", "F#6"), ("A5", "D6", "E6"))[n % 4]):
            sfx(at + k * 0.075, bell(hz(note), 2.0), 0.3, -0.2 + 0.18 * k, 0.6)
    elif name == "alert":
        for k in (0, 0.13):
            sfx(at + k, pluck(hz("C#5"), 0.8, 0.4), 0.3, 0.1)
    elif name == "click":
        t = times(0.06)
        sfx(at, band(rng.standard_normal(t.size), 1200, 7000) * np.exp(-t * 170) + 0.5 * np.sin(2 * np.pi * 190 * t) * np.exp(-t * 90), 0.42, 0, 0.12)
    elif name == "whoosh":
        big = c.get("big")
        d = 1.0 if big else 0.8
        f0, f1 = (260, 2600) if c.get("up") else (2400, 420)
        peak = 0.42
        sfx(at, noise_sweep(d, f0, f1, lambda p: np.exp(-(((p - peak) / 0.2) ** 2))), 0.62 if big else 0.2 if c.get("soft") else 0.38, 0, 0.3)
    elif name == "riser":
        d = c["dur"]
        sfx(at, noise_sweep(d, 280, 6500, lambda p: p**2.6, 0.8), 0.55)
        t = times(d)
        f = hz("D3") * 2 ** (2 * (t / d) ** 2)
        sfx(at, np.sin(2 * np.pi * np.cumsum(f) / SR) * (t / d) ** 3 * np.clip((d - t) / 0.03, 0, 1), 0.12)
    elif name == "collapse":
        sfx(at, noise_sweep(0.78, 3200, 190, lambda p: p**1.8 * np.clip((1 - p) / 0.06, 0, 1)), 0.55, 0, 0.1)
    elif name == "thud":
        sfx(at, kick(0.8), 0.5, 0, 0.5)
    elif name in ("bloom", "logo"):
        g = 0.55 if name == "logo" else 1.0
        t = times(2.6)
        f = 34 + 60 * np.exp(-t * 7)
        sfx(at, np.tanh(np.sin(2 * np.pi * np.cumsum(f) / SR) * 1.4) * np.exp(-t * 2.1) * np.clip((2.6 - t) / 0.4, 0, 1), 0.72 * g, 0, 0.15)
        sfx(at, noise_sweep(2.2, 5200, 900, lambda p: np.exp(-p * 5.5), 1.4), 0.55 * g, 0, 0.6)
        for k, note in enumerate(("D5", "A5", "D6", "F#6", "A6", "D7")):
            sfx(at + 0.05 + k * 0.07, bell(hz(note), 3.4), 0.3 * g, (-1) ** k * 0.55, 0.9)
    elif name == "sparkle":
        for k in range(7):
            sfx(at + k * 0.055, bell(hz(PENTA[(k * 3) % 8]) * 2, 1.2), 0.085, rng.uniform(-0.8, 0.8), 0.9)
    elif name == "spark":  # the star's flight
        sfx(at, noise_sweep(0.6, 1500, 7000, lambda p: np.sin(np.pi * p) ** 2, 0.6), 0.2, 0, 0.5)
        for k in range(6):
            sfx(at + k * 0.075, bell(hz(PENTA[k + 1]) * 2, 0.8), 0.07 + 0.012 * k, -0.6 + 0.24 * k, 0.8)

# ---------- Mix ----------

time = np.arange(pads.shape[1]) / SR
# The kick makes room for itself.
duck = np.ones_like(time)
for bar in range(8, 26):
    if not 20 <= bar < 22:
        for beat in range(4):
            i = int((bar * 2 + beat * 0.5) * SR)
            t = times(0.34)
            duck[i : i + t.size] = np.minimum(duck[i : i + t.size], 1 - 0.42 * np.exp(-t * 11))
pads *= duck
sub *= duck
# A held breath before each star opens.
breath = np.ones_like(time)
for star in (10.0, 54.0):
    breath *= 1 - np.clip(1 - np.abs(time - (star - 0.16)) / 0.16, 0, 1) ** 0.5 * 0.92

music = band(pads, 130) * 0.88 + keys + drums * 0.78 + low * 0.9 + band(sub, None, 420) * 0.8
music += delay(keys) * 0.30 + reverb(pads * 0.35 + keys * 0.55 + drums * 0.05, 3.2) * 0.62
music *= breath
effects = fx + reverb(wet, 3.0, 7000) * 0.75
# Night is quiet and close; the day opens up.
music *= ramp(time, ((0, 0.42), (6, 0.5), (9.5, 0.68), (9.95, 1.0), (54, 1.0), (56, 0.86), (72, 0.8)))
effects *= ramp(time, ((0, 0.6), (9, 0.8), (9.9, 1.0), (72, 1.0)))
mix = music * 0.82 + effects * 0.92
mix += band(mix, 2400, None, 1) * 0.95  # air
mix = band(mix, 28)[:, :N]

# Gentle glue, then a clean ceiling.
level = np.sqrt(band((mix**2).mean(axis=0), None, 6, 1).clip(1e-9))
mix *= np.minimum(1, (0.24 / np.maximum(level, 0.24)) ** 0.3)
mix *= ramp(np.arange(N) / SR, ((0, 0), (0.04, 1), (DUR - 1.4, 1), (DUR, 0)))
mix *= 0.62 / np.percentile(np.abs(mix), 99.5)
mix = np.where(np.abs(mix) < 0.6, mix, np.sign(mix) * (0.6 + 0.27 * np.tanh((np.abs(mix) - 0.6) / 0.27)))
voice_file = HERE / "build" / "voice.wav"
if voice_file.exists():
    with wave.open(str(voice_file)) as f:
        voice = np.frombuffer(f.readframes(N), "<i2") / 32768
    voice = np.pad(voice, (0, N - len(voice)))
    voice = band(voice, 85) + band(voice, 2800, 9000) * 0.35  # less rumble, more presence
    loud = np.sqrt(band(voice**2, None, 12, 1).clip(1e-9))
    voice *= (0.1 / np.maximum(loud, 0.05)) ** 0.35  # evens out the words
    voice *= 0.23 / np.sqrt(np.mean(voice[loud > 0.03] ** 2))
    # The music steps back just before each line and returns after it, most where words are understood.
    talking = np.convolve(loud[::480] > 0.012, np.ones(60), "same") > 0
    under = np.interp(np.arange(N), np.arange(talking.size) * 480, np.convolve(np.pad(talking.astype(float), 15, "edge"), np.hanning(33)[1:-1] / 16, "valid"))
    bed = 0.8 * ramp(time[:N], ((0, 1), (9, 1), (10.5, 0.86), (52, 0.86), (56, 0.74), (72, 0.74)))
    mix = mix * bed * (1 - 0.6 * under) - band(mix * bed, 700, 5000) * (0.17 * under)
    mix = mix + pan(voice) + reverb(pan(voice), 1.1, 5000)[:, :N] * 0.05
    # A look-ahead limiter: turns the loudest moments down smoothly instead of clipping them.
    step = SR // 1000
    peak = np.abs(mix).max(axis=0)[: N // step * step].reshape(-1, step).max(axis=1)
    held = np.lib.stride_tricks.sliding_window_view(np.pad(peak, 12, "edge"), 25).max(axis=1)
    gain = np.convolve(np.pad(np.minimum(1, 1.02 / held), 10, "edge"), np.hanning(23)[1:-1] / 11, "valid")
    mix *= 1.12 * np.interp(np.arange(N), np.arange(gain.size) * step, gain)
mix *= 0.75  # about -14 LUFS, where YouTube and the social sites play it back
with wave.open(str(HERE / "build" / "score.wav"), "wb") as out:
    out.setnchannels(2)
    out.setsampwidth(2)
    out.setframerate(SR)
    out.writeframes((mix.T * 32767).astype("<i2").tobytes())
print(f"score.wav, {DUR}s")
