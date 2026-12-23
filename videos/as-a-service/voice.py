"""Narration for "Your office, as a service", spoken by the open Kokoro voice model (Apache-2.0, runs offline).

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
    ("1a", "You don't need another app.", 1.0),
    ("1b", "You need the work done.", 0.98),
    ("2a", "Meet Celestial.", 0.96),
    ("2b", "Your office, as a service.", 0.94),
    ("3a", "A cleaner calls out.", 1.0),
    ("3b", "An A.I. agent reads the schedule,", 1.02),
    ("3c", "checks your rules,", 1.0),
    ("3d", "and texts who's free.", 1.0),
    ("3e", "Priya says yes.", 1.0),
    ("3f", "Covered.", 0.92),
    ("4a", "Quotes. Hiring. Client changes.", 0.96),
    ("4b", "Handled the same way.", 1.0),
    ("5a", "Outside your rules?", 1.0),
    ("5b", "It stops, and asks you.", 0.98),
    ("6a", "We set it up with you.", 0.98),
    ("6b", "Then it gets to work.", 0.98),
    ("7a", "Celestial. Your office, as a service.", 0.94),
    ("7b", "Book a call.", 0.94),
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
