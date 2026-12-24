"""Narration for "What happens on the call", spoken by the open Kokoro voice model (Apache-2.0, runs offline).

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
    ("1a", "Thinking about booking a call?", 1.0),
    ("1b", "Here's the plan.", 1.0),
    ("1c", "It isn't a generic demo.", 1.0),
    ("2a", "First, we look at what takes up your time.", 1.03),
    ("3a", "Then, what you'd hand off first, and the rules it follows.", 1.03),
    ("4a", "And what it takes to get started, costs included.", 1.03),
    ("5a", "Pick a time that suits you.", 1.0),
    ("5b", "And bring the one job you'd love to hand off.", 1.0),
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
