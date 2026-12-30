"""Narration for "One text", spoken by the open Kokoro voice model (Apache-2.0, runs offline).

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
    ("1a", "A new customer just texted you.", 1.0),
    ("1b", "Here's exactly what Celestial does.", 1.0),
    ("2a", "It writes back, with a quote from your own prices.", 1.0),
    ("2b", "You tap approve. Or let it send on its own.", 1.0),
    ("3a", "Nora opens the quote, and picks a time.", 1.0),
    ("3b", "If she goes quiet, it follows up.", 1.0),
    ("4a", "The job lands on your calendar.", 1.0),
    ("4b", "It texts a cleaner who's free, and Lena says yes.", 1.0),
    ("5a", "Nora has a question.", 1.0),
    ("5b", "It answers, straight from her visit.", 1.0),
    ("6a", "After the clean, it checks the checklist, and the photos.", 1.0),
    ("6b", "One missing? It asks for it.", 1.0),
    ("7a", "Then it asks how it went,", 1.0),
    ("7b", "and offers a regular plan.", 1.0),
    ("7c", "Nora says yes.", 0.98),
    ("8a", "You set the prices, and the limits.", 1.0),
    ("8b", "Past those, it asks you first.", 1.0),
    ("9a", "One text. One regular client.", 0.96),
    ("9b", "Book a call.", 0.94),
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
