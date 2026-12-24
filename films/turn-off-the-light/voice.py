"""Narration for "Turn off the light", spoken by the open Kokoro voice model.

  pip install kokoro-onnx soundfile numpy
  python voice.py <kokoro.onnx> <voices.bin> <out-dir>

One WAV per line, named after its cue in cues.json. "Selestial" is spelled
"Celestial" here so the model says it correctly. To use a recorded voice instead,
save its lines under the same names; check each still ends before the next cue.
"""
import os
import sys

import numpy as np
import soundfile as sf

VOICE = "af_heart"
LINES = [  # cue, words, speed
    ("1a", "It's almost nine at night.", 0.9),
    ("1b", "And your cleaning business, is still texting you.", 0.93),
    ("2a", "A cleaner can't make Thursday.", 1),
    ("2b", "A new customer wants a price.", 1),
    ("2c", "A regular wants a discount.", 1),
    ("3a", "Meet Celestial.", 0.92),
    ("3b", "The A.I. office team for cleaning companies.", 0.96),
    ("4a", "Jo called out. So Dispatch checks who's free, who's cleared for the job, and who can get there on time.", 1.02),
    ("4b", "It texts Priya.", 0.96),
    ("4c", "She's in. Thursday's covered.", 0.96),
    ("5a", "Erin wants a price. So Sales builds the quote from your own price list,", 1.02),
    ("5b", "offers times you can actually staff,", 1.0),
    ("5c", "and books Friday at nine.", 0.98),
    ("6a", "And Maria? She wants twenty percent off. Your limit is ten.", 1.0),
    ("6b", "So Celestial stops, and asks you.", 0.94),
    ("6c", "You set the prices. You decide what needs your approval.", 0.97),
    ("7a", "Eight agents, working from the same records.", 0.98),
    ("7b", "And you can see every step.", 0.97),
    ("8a", "So tomorrow, at almost nine at night,", 0.92),
    ("8b", "you can just turn off the light.", 0.9),
    ("9a", "You set the standards. Celestial carries the work forward.", 0.94),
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
