"""Narration for "Hand it over", spoken by the open Kokoro voice model (Apache-2.0, runs offline).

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
    ("1a", "Don't manage it.", 0.98),
    ("1b", "Hand it over.", 0.96),
    ("2a", "Dispatch has it.", 0.98),
    ("2b", "It reads your schedule,", 1.0),
    ("2c", "checks who's free,", 1.0),
    ("2d", "and texts Devon.", 1.0),
    ("3a", "You see every step.", 0.98),
    ("3b", "Devon says yes. Covered.", 0.98),
    ("4a", "Your rules. Your call.", 0.96),
    ("4b", "Past your limit, it asks you first.", 1.0),
    ("5a", "It comes back done.", 0.96),
    ("6a", "Celestial. Your office work, as a service.", 0.96),
    ("6b", "Book a call.", 0.94),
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
