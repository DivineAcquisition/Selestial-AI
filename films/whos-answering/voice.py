"""Narration for "Who's answering?", spoken by the open Kokoro voice model (Apache-2.0, runs offline).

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
    ("1a", "Your phone won't stop.", 1.0),
    ("1b", "So, who's answering?", 0.98),
    ("2a", "Hand it off to your A.I. team.", 1.0),
    ("3a", "Dispatch finds cover.", 1.0),
    ("3b", "Sales sends the price.", 1.0),
    ("3c", "Care moves the clean.", 1.0),
    ("3d", "Recruiter books the interview.", 1.02),
    ("8a", "You choose what they do alone.", 1.02),
    ("8b", "Everything else waits for you.", 1.0),
    ("0a", "So, what would you hand off first?", 0.98),
    ("0b", "Book a call, and we'll map out your A.I. team.", 1.0),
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
