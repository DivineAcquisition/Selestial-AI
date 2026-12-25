"""Speaks a lesson's narration, one file for each sentence, with Kokoro (Apache-2.0, runs offline): the films' voice.

  python voice.py <models dir> <lesson number> [only these beats…]

Reads build/<n>/say.json (timeline.mjs --say writes it). "Celestial" is how the voice should read "Selestial".
A sentence already spoken with the same words is kept, so one changed line costs one line.
"""
import hashlib, json, os, sys, numpy as np, soundfile as sf
from kokoro_onnx import Kokoro
m, n = sys.argv[1], sys.argv[2]; k = Kokoro(f"{m}/kokoro-v1.0.onnx", f"{m}/voices-v1.0.bin")
os.makedirs(f"build/{n}/voice", exist_ok=True); done = {}
for line in json.load(open(f"build/{n}/say.json")):
    text = line["text"].replace("Selestial", "Celestial").replace("ZIP", "zip").replace("…", ".").replace("10%", "ten percent")
    for a, b in line.get("say", {}).items(): text = text.replace(a, b)
    f = f"build/{n}/voice/{hashlib.sha1(text.encode()).hexdigest()[:12]}.wav"; done[line["key"]] = os.path.basename(f)
    if os.path.exists(f): continue
    a, sr = k.create(text, voice="af_heart", speed=1.0, lang="en-us"); on = np.where(np.abs(a) > .01)[0]
    a = a[max(0, on[0] - int(.02 * sr)):on[-1] + int(.12 * sr)]; a[-int(.05 * sr):] *= np.linspace(1, 0, int(.05 * sr)); sf.write(f, a, sr); print(line["key"], round(len(a) / sr, 2), line["text"], flush=True)
json.dump({key: {"file": f, "s": sf.info(f"build/{n}/voice/{f}").duration} for key, f in done.items()}, open(f"build/{n}/voice.json", "w"), indent=1)
