"""The spoken words, timed one by one, from the voice lines and cues.json.

  pip install soundfile numpy faster-whisper && python captions.py
Writes words.js (the headlines light up from it) and captions.vtt (player captions).
"""
import json, re, numpy as np, soundfile as sf
from faster_whisper import WhisperModel
lines = dict(re.findall(r'\("(\d\w)", "([^"]+)", [\d.]+\)', open("voice.py").read())); at = json.load(open("cues.json"))["voice"]
say = lambda s: s.replace("Celestial", "Selestial").replace("A.I.", "AI").replace("'", "’"); ts = lambda s: f"00:{int(s // 60):02}:{s % 60:06.3f}"
model = WhisperModel("base.en", device="cpu", compute_type="int8"); words = {}; vtt = ["WEBVTT", ""]; keys = list(at)
for i, k in enumerate(keys):
    x, r = sf.read(f"audio/voice/{k}.wav", dtype="float32"); long = len(x) / r; n = int(long * 16000); x = np.interp(np.arange(n) * r / 16000, np.arange(len(x)), x).astype("float32")
    heard = [w for s in model.transcribe(x, word_timestamps=True, language="en")[0] for w in s.words]; said = say(lines[k]).split()
    if len(heard) == len(said): starts = [min(w.start, long) for w in heard]
    else: print("by length:", k, [w.word for w in heard]); total = sum(map(len, said)); starts = [sum(map(len, said[:j])) / total * long for j in range(len(said))]
    words[k] = [[w, round(at[k] + s, 2)] for w, s in zip(said, starts)]
    end = min(at[k] + long + .25, at[keys[i + 1]] - .02 if i + 1 < len(keys) else 1e9); vtt += [f"{ts(at[k])} --> {ts(end)}", say(lines[k]), ""]
open("words.js", "w").write("// Written by captions.py: [word, second it is spoken]\nwindow.WORDS = " + json.dumps(words, ensure_ascii=False).replace("]], ", "]],\n  ") + ";\n"); open("captions.vtt", "w").write("\n".join(vtt)); print(open("words.js").read())
