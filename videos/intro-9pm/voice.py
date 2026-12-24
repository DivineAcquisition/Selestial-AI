"""
The voiceover, spoken by Kokoro (an open voice model, Apache 2.0) on this machine.

    pip install kokoro-onnx numpy
    python3 videos/intro-9pm/voice.py      writes build/voice.wav; score.py mixes it in

The first run downloads the model (350 MB) into build/model.
"""

import json
import urllib.request
import wave
from pathlib import Path

import numpy as np
from kokoro_onnx import Kokoro

BUILD = Path(__file__).parent / "build"
SR = 48000
VOICE = "af_heart"

# When each line starts, the latest it may end, its pace, and the words. The times follow film.js.
LINES = [
    (0.45, 1.9, 0.92, "It's nine P M."),
    (2.55, 4.4, 1.0, "A new lead wants a price."),
    (4.55, 6.4, 1.0, "A cleaner just called out."),
    (6.6, 9.0, 0.94, "And it's all... waiting on you."),
    (10.75, 12.0, 0.92, "Meet Selestial."),
    (12.1, 14.7, 1.04, "An AI office team for your cleaning business."),
    (15.6, 17.1, 0.95, "Eight agents."),
    (17.55, 19.7, 0.95, "One shared system."),
    (20.85, 23.1, 0.95, "When a lead asks, Sales answers."),
    (23.3, 26.4, 1.0, "With your prices, and your open times."),
    (27.8, 29.2, 1.0, "And it's booked."),
    (30.3, 31.9, 0.98, "A cleaner calls out."),
    (32.1, 33.9, 0.9, "Dispatch finds cover."),
    (34.2, 36.4, 1.0, "It asks the first person in your order."),
    (37.5, 39.6, 1.0, "And your customer keeps their visit."),
    (40.05, 41.6, 0.95, "You set the rules."),
    (42.1, 43.9, 1.0, "Loosen them when you're ready."),
    (44.25, 46.2, 0.95, "And it knows when to ask."),
    (48.1, 51.2, 0.97, "Every Monday: what got done, and what needs you."),
    (54.25, 56.1, 0.9, "You set the standards."),
    (56.55, 59.0, 0.92, "Selestial carries the work forward."),
    (60.4, 63.2, 0.95, "Book a call, at selestial dot I O."),
]
MODEL = "https://huggingface.co/fastrtc/kokoro-onnx/resolve/main/"


def model(name):
    path = BUILD / "model" / name
    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        part = path.with_suffix(".part")
        urllib.request.urlretrieve(MODEL + name, part)
        part.rename(path)
    return str(path)


def trimmed(y, sr):
    """Without the silence around the words, and with soft edges."""
    loud = np.flatnonzero(np.abs(y) > 0.012 * np.abs(y).max())
    y = y[max(0, loud[0] - sr // 50) : loud[-1] + sr // 12].copy()
    n = sr // 200
    y[:n] *= np.linspace(0, 1, n)
    y[-4 * n :] *= np.linspace(1, 0, 4 * n)
    return y


def resampled(y, sr):
    """To the film's sample rate, through the spectrum (24 kHz to 48 kHz adds no new tones)."""
    n = round(len(y) * SR / sr)
    spec = np.fft.rfft(y)
    out = np.zeros(n // 2 + 1, complex)
    m = min(len(out), len(spec))
    out[:m] = spec[:m]
    return np.fft.irfft(out, n) * n / len(y)


def main():
    duration = json.loads((BUILD / "cues.json").read_text())["duration"]
    track = np.zeros(int(duration * SR))
    kokoro = Kokoro(model("kokoro-v1.0.onnx"), model("voices-v1.0.bin"))
    late = []
    for at, end, pace, words in LINES:
        # The name is said like "celestial": suh-LES-chuhl.
        sounds = kokoro.tokenizer.phonemize(words.replace("Selestial", "celestial").replace("selestial", "celestial"), "en-us")
        y, sr = kokoro.create(sounds.replace("səlˈɛstjəl", "səlˈɛsʧəl"), voice=VOICE, speed=pace, is_phonemes=True)
        y = resampled(trimmed(y, sr), sr)
        y *= 0.1 / np.sqrt(np.mean(y[np.abs(y) > 0.02 * np.abs(y).max()] ** 2))
        stop = at + len(y) / SR
        print(f"{at:6.2f} -> {stop:6.2f}  (by {end:5.2f}){'  LATE' if stop > end else ''}  {words}")
        if stop > end:
            late.append(words)
        i = int(at * SR)
        track[i : i + len(y)] += y[: len(track) - i]
    if late:
        raise SystemExit("These lines run past their picture: " + "; ".join(late))
    with wave.open(str(BUILD / "voice.wav"), "wb") as out:
        out.setnchannels(1)
        out.setsampwidth(2)
        out.setframerate(SR)
        out.writeframes((np.clip(track, -1, 1) * 32767).astype("<i2").tobytes())


if __name__ == "__main__":
    main()
