"""Narration for "Don't touch your phone", spoken by the open Kokoro voice model.

  pip install kokoro-onnx soundfile numpy
  python voice.py <kokoro.onnx> <voices.bin> <out-dir>

One WAV per line, named after its cue in cues.json. "Selestial" is spelled
"Celestial" here so the model says it correctly.
"""
import os
import sys

import numpy as np
import soundfile as sf

VOICE = "af_heart"
LINES = [  # cue, words, speed
    ("1a", "Your cleaner just called out.", 1.08),
    ("1b", "Don't touch your phone.", 0.96),
    ("2a", "Celestial's A.I. agent is already on it.", 1.08),
    ("2b", "It checks who's free, and who's cleared for the job.", 1.1),
    ("3a", "It texts Luis.", 1.04),
    ("3b", "He can't.", 0.96),
    ("3c", "So it asks Priya.", 1.04),
    ("3d", "She's in.", 0.94),
    ("4a", "You get one message.", 1.0),
    ("4b", "And you never left the table.", 0.93),
    ("5a", "So, what's the first thing you'd hand off?", 0.98),
    ("5b", "Celestial. A.I. agents for cleaning companies.", 0.98),
]


def main(model, voices, out):
    from kokoro_onnx import Kokoro

    os.makedirs(out, exist_ok=True)
    kokoro = Kokoro(model, voices)
    for cue, words, speed in LINES:
        audio, rate = kokoro.create(words, voice=VOICE, speed=speed, lang="en-us")
        loud = np.where(np.abs(audio) > 0.008)[0]  # trim the silence the model leaves around a line
        audio = audio[max(0, loud[0] - 300) : loud[-1] + 1800]
        sf.write(os.path.join(out, f"{cue}.wav"), audio, rate)
        print(f"{cue}  {len(audio) / rate:.2f}s  {words}")


if __name__ == "__main__":
    main(*sys.argv[1:4])
