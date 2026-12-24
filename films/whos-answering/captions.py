"""Captions from the voice lines and their places in score.py.

  pip install soundfile faster-whisper && python captions.py
Writes captions.vtt (player captions) and captions.js (the on-screen words, timed one by one).
"""
import json, re, soundfile as sf
from faster_whisper import WhisperModel
src = open("voice.py").read(); lines = dict(re.findall(r'\("(\d\w)", "([^"]+)", [\d.]+\)', src))
at = {k: float(v) for k, v in re.findall(r'"(\d\w)": ([\d.]+)', open("score.py").read())}
ts = lambda s: f"00:{int(s // 60):02}:{s % 60:06.3f}"
say = lambda s: s.replace("Celestial", "Selestial").replace("A.I.", "AI").replace("'", "’")
out = ["WEBVTT", ""]; keys = list(at); ends = {}
for i, k in enumerate(keys):
    end = at[k] + sf.info(f"audio/voice/{k}.wav").duration + .25
    if i + 1 < len(keys): end = min(end, at[keys[i + 1]] - .02)
    ends[k] = end; out += [f"{ts(at[k])} --> {ts(end)}", say(lines[k]), ""]
open("captions.vtt", "w").write("\n".join(out))

HEADLINES = {"1a", "1b", "2a", "0a", "0b"}  # already on screen, word for word
model = WhisperModel("base.en", device="cpu", compute_type="int8"); reel = []
for k in keys:
    if k in HEADLINES: continue
    x, r = sf.read(f"audio/voice/{k}.wav", dtype="float32"); n = int(len(x) * 16000 / r)
    import numpy as np; x = np.interp(np.arange(n) * r / 16000, np.arange(len(x)), x).astype("float32")
    heard = [w for s in model.transcribe(x, word_timestamps=True, language="en")[0] for w in s.words]; words = say(lines[k]).split()
    if len(heard) == len(words) + 1: i = next(i for i, w in enumerate(heard) if w.word.strip() == "Recruit"); heard[i].end = heard[i + 1].end; del heard[i + 1]  # it hears "Recruiter" as two words
    assert len(heard) == len(words), (k, [w.word for w in heard])
    timed = [[w, round(float(at[k] + max(h.start, h.end - .6)), 2)] for w, h in zip(words, heard)]
    chunks, size = [timed], lambda c: len(" ".join(w[0] for w in c))
    while max(map(size, chunks)) > 40:  # one line on screen: split the longest at a comma, or before "and", or in the middle
        i = max(range(len(chunks)), key=lambda j: size(chunks[j])); c = chunks[i]; mid = lambda n: abs(size(c[:n]) - size(c[n:]))
        cut = min(range(1, len(c)), key=lambda n: mid(n) - (100 if c[n - 1][0].endswith(",") else 60 if c[n][0] in ("and", "is") else 0)); chunks[i:i + 1] = [c[:cut], c[cut:]]
    for i, c in enumerate(chunks):
        b = chunks[i + 1][0][1] - .1 if i + 1 < len(chunks) else round(ends[k], 2)
        reel.append({"y": 1112, "a": round(max(at[k], c[0][1] - .08), 2), "b": round(b, 2), "words": c})
open("captions.js", "w").write("// Written by captions.py: [word, second it is spoken]\nwindow.CAPTIONS = " + json.dumps(reel, ensure_ascii=False).replace("}, {", "},\n  {") + ";\n")
print(open("captions.js").read())
