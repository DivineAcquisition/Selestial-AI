"""Narration for "Keep driving", spoken by the open Kokoro voice model (Apache-2.0, runs offline).

  pip install kokoro-onnx soundfile numpy
  python voice.py <kokoro.onnx> <voices.bin>

Writes audio/voice/<line>.wav; score.py places them. "Selestial" is spelled "Celestial" so the model says it correctly.
"""
import os
import sys

import numpy as np
import soundfile as sf

VOICE = "af_heart"
LINES = [  # line, words, speed
    ("1a", "A new customer wants a price.", 1.02),
    ("1b", "Keep driving.", 0.94),
    ("2a", "Celestial's A.I. sales agent is already on it.", 1.08),
    ("2b", "It quotes from the prices you set.", 1.05),
    ("2c", "Erin picks a time.", 1.04),
    ("2d", "Booked.", 0.95),
    ("3a", "Custom job? It asks you first.", 1.02),
    ("4a", "And when you park,", 1.0),
    ("4b", "it's already booked.", 0.98),
    ("5a", "So, what's the first thing you'd hand off?", 0.98),
    ("5b", "Celestial. A.I. agents for cleaning companies.", 1.08),
]


def main():
    from kokoro_onnx import Kokoro
    model = Kokoro(sys.argv[1], sys.argv[2])
    os.makedirs("audio/voice", exist_ok=True)
    for name, words, speed in LINES:
        a, sr = model.create(words, voice=VOICE, speed=speed, lang="en-us")
        loud = np.where(np.abs(a) > 0.01)[0]
        a = a[max(0, loud[0] - int(0.02 * sr)):loud[-1] + int(0.12 * sr)]
        a[-int(0.05 * sr):] *= np.linspace(1, 0, int(0.05 * sr))
        sf.write(f"audio/voice/{name}.wav", a, sr)
        print(name, round(len(a) / sr, 2), words)


if __name__ == "__main__":
    main()
