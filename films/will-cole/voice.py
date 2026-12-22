"""The narrator of "Will Cole", spoken by the open Kokoro voice model (Apache-2.0, runs offline).

  pip install kokoro-onnx soundfile numpy
  python voice.py <kokoro.onnx> <voices.bin>

Writes audio/voice/<line>.wav; score.py places them. "Selestial" is spelled "Celestial" so the model says it correctly.
"""
import os
import sys

import numpy as np
import soundfile as sf

VOICE = "af_heart"
LINES = [  # line, words, speed. Will's own words are recordings in audio/will and are never synthesised.
    ("1a", "Sixteen thousand dollars, in new monthly recurring revenue.", 1.08),
    ("1b", "In forty two days.", 1.0),
    ("2a", "Don't take our word for it.", 1.0),
    ("2b", "Take Will's.", 0.96),
    ("2c", "Will owns a cleaning company.", 1.0),
    ("3a", "Celestial is an A.I. team for cleaning companies.", 1.02),
    ("8a", "You choose what they do alone.", 1.02),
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
