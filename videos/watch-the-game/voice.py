"""Narration for "Watch the game", spoken by the open Kokoro voice model (Apache-2.0, runs offline).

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
    ("1a", "You need another cleaner.", 1.0),
    ("1b", "Watch the game.", 0.92),
    ("2a", "Celestial's A.I. recruiter is already on it.", 1.08),
    ("2b", "It reminds her.", 1.0),
    ("2c", "Checks what you require.", 1.02),
    ("2d", "And books the interview.", 1.0),
    ("3a", "Who gets hired? That's your call.", 0.98),
    ("4a", "And you?", 0.92),
    ("4b", "You saw the goal.", 0.94),
    ("5a", "So, what would you hand off first?", 0.98),
    ("5b", "Book a call, and we'll map out your A.I. team.", 1.04),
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
