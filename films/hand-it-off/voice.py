"""Narration for "Hand it off", spoken by the open Kokoro voice model (Apache-2.0, runs offline).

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
    ("1a", "You run a cleaning company.", 1.0),
    ("1b", "Your phone runs you.", 1.0),
    ("2a", "So, hand it off.", 0.92),
    ("3a", "Meet Celestial. An A.I. team for cleaning companies.", 1.02),
    ("4a", "A cleaner calls out.", 1.02),
    ("4b", "Dispatch texts your available cleaners, in the order you set.", 1.05),
    ("4c", "Priya says yes. You're covered.", 1.0),
    ("5a", "Someone wants a price.", 1.02),
    ("5b", "Sales quotes from your price list, and books the job.", 1.03),
    ("6a", "A client needs to move Friday.", 1.04),
    ("6b", "Care finds a time that works, and moves it.", 1.04),
    ("7a", "Someone applies.", 1.02),
    ("7b", "Recruiter screens them, and books the interview.", 1.04),
    ("7c", "You make the hire.", 1.0),
    ("8a", "You choose what they do alone.", 1.02),
    ("8b", "Everything else waits for you.", 1.0),
    ("9a", "Four things handled.", 1.0),
    ("9b", "One that needs you.", 0.96),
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
