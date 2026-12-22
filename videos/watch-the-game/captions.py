"""Captions from the voice lines and their places in score.py.

  pip install soundfile numpy faster-whisper && python captions.py
Writes captions.vtt (player captions) and captions.js (the on-screen words, timed one by one).
"""
import json, re, numpy as np, soundfile as sf
from faster_whisper import WhisperModel
lines = dict(re.findall(r'\("(\d\w)", "([^"]+)", [\d.]+\)', open("voice.py").read()))
at = {k: float(v) for k, v in re.findall(r'"(\d\w)": ([\d.]+)', open("score.py").read())}
ts = lambda s: f"00:{int(s // 60):02}:{s % 60:06.3f}"
say = lambda s: s.replace("Celestial", "Selestial").replace("A.I.", "AI").replace("'", "’")
out = ["WEBVTT", ""]; keys = list(at); ends = {}
for i, k in enumerate(keys):
    end = at[k] + sf.info(f"audio/voice/{k}.wav").duration + .25
    if i + 1 < len(keys): end = min(end, at[keys[i + 1]] - .02)
    ends[k] = end; out += [f"{ts(at[k])} --> {ts(end)}", say(lines[k]), ""]
open("captions.vtt", "w").write("\n".join(out))

SPOKEN = {"2a": 24, "2b": 40, "2c": 40, "2d": 40}  # the rest are headlines already, word for word; the number is the longest line
model = WhisperModel("base.en", device="cpu", compute_type="int8"); shown = []
for k, most in SPOKEN.items():
    x, r = sf.read(f"audio/voice/{k}.wav", dtype="float32"); n = int(len(x) * 16000 / r); x = np.interp(np.arange(n) * r / 16000, np.arange(len(x)), x).astype("float32")
    heard = [w for s in model.transcribe(x, word_timestamps=True, language="en")[0] for w in s.words]; words = say(lines[k]).split()
    if len(heard) != len(words): print("evenly spaced:", k, [w.word for w in heard]); total = sum(map(len, words)); starts = [sum(map(len, words[:i])) / total * len(x) / 16000 for i in range(len(words))]
    else: starts = [h.start for h in heard]
    timed = [[w, round(at[k] + s, 2)] for w, s in zip(words, starts)]; size = lambda c: len(" ".join(w[0] for w in c)); parts = [timed]
    if size(timed) > most: cut = min(range(1, len(timed)), key=lambda n: abs(size(timed[:n]) - size(timed[n:]))); parts = [timed[:cut], timed[cut:]]
    for i, c in enumerate(parts): shown.append({"a": round(max(at[k], c[0][1] - .08), 2), "b": round(parts[i + 1][0][1] - .1 if i + 1 < len(parts) else ends[k] + (.35 if k != "2a" else 0), 2), "words": c})
open("captions.js", "w").write("// Written by captions.py: [word, second it is spoken]\nwindow.CAPTIONS = " + json.dumps(shown, ensure_ascii=False).replace("}, {", "},\n  {") + ";\n"); print(open("captions.js").read())
