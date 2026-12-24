"""Speaks a film's lines with Kokoro (Apache-2.0, runs offline). A film's voice.py calls speak(LINES).

  pip install kokoro-onnx soundfile numpy
  python voice.py <models dir holding kokoro-v1.0.onnx and voices-v1.0.bin> [only these lines…]

"Celestial" is on purpose: it is how the voice should read "Selestial" (tutorials/voice/voice.json).
Writes audio/voice/<line>.wav; score.py places them.
"""
import os, sys, numpy as np, soundfile as sf
def speak(lines, voice="af_heart", speed=1.03):
    from kokoro_onnx import Kokoro
    m, only = sys.argv[1], sys.argv[2:]; k = Kokoro(f"{m}/kokoro-v1.0.onnx", f"{m}/voices-v1.0.bin"); os.makedirs("audio/voice", exist_ok=True)
    for name, text in lines.items():
        if only and name not in only: continue
        a, sr = k.create(text, voice=voice, speed=speed, lang="en-us"); on = np.where(np.abs(a) > .01)[0]
        a = a[max(0, on[0] - int(.02 * sr)):on[-1] + int(.12 * sr)]; a[-int(.05 * sr):] *= np.linspace(1, 0, int(.05 * sr)); sf.write(f"audio/voice/{name}.wav", a, sr); print(name, round(len(a) / sr, 2), text)
