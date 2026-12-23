"""Narration for "The office", spoken by the open Kokoro voice model (Apache-2.0, runs offline).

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
    ("1a", "You clean all day.", 0.96),
    ("1b", "Then the office starts.", 0.98),
    ("2a", "Meet Celestial.", 0.94),
    ("2b", "Its A.I. agents run your office.", 1.0),
    ("3a", "Someone wants a price.", 1.0),
    ("3b", "Sales sends your price, and books the job.", 1.0),
    ("4a", "Dispatch finds a cleaner who's free.", 1.0),
    ("4b", "Priya says yes.", 1.0),
    ("5a", "Someone applies.", 1.0),
    ("5b", "Recruiter checks your requirements, and books the interview.", 1.02),
    ("6a", "A client needs to move Friday.", 1.0),
    ("6b", "Care moves it, and lets her know.", 1.0),
    ("7a", "And when it's past your limit?", 0.98),
    ("7b", "It comes to you.", 0.98),
    ("8a", "You decide. It handles the rest.", 1.0),
    ("9a", "You run the company.", 0.96),
    ("9b", "Celestial runs the office.", 0.95),
    ("9c", "Book a call.", 0.94),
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
