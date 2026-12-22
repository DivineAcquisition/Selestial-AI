"""The words on screen, timed one by one, from the voice lines, Will's recordings and their places in score.py.

  pip install soundfile faster-whisper && python captions.py
Writes captions.js (on-screen words, and the level of Will's voice sixty times a second) and captions.vtt / captions-words.vtt.
"""
import json, re, numpy as np, soundfile as sf
from faster_whisper import WhisperModel
lines = dict(re.findall(r'\("(\d\w)", "([^"]+)", [\d.]+\)', open("voice.py").read()))
at = {k: float(v) for k, v in re.findall(r'"([\w/]+)": ([\d.]+)', open("score.py").read())}
wav = lambda k: f"audio/{k}.wav" if "/" in k else f"audio/voice/{k}.wav"
dur = lambda k: sf.info(wav(k)).duration
at["1b"] = round(at["1a"] + dur("1a") + .02, 2)
lines["will/a"] = "Hello, my name is Will Cole. I'm the owner of Mean Cleaning and Restoration."
lines["will/b"] = "\u201c\u2026Celestial, which is very effective to helping you grow your business and also acquiring the customers that you need.\u201d"
say = lambda s: s.replace("Celestial", "Selestial").replace("A.I.", "AI").replace("'", "\u2019")
model = WhisperModel("base.en", device="cpu", compute_type="int8")
def words(k):
    x, r = sf.read(wav(k), dtype="float32"); n = int(len(x) * 16000 / r); x = np.interp(np.arange(n) * r / 16000, np.arange(len(x)), x).astype("float32")
    heard = [w for s in model.transcribe(x, word_timestamps=True, language="en")[0] for w in s.words]; mine = say(lines[k]).split()
    assert len(heard) == len(mine), (k, [w.word for w in heard]); return [[w, round(float(at[k] + max(h.start, h.end - .6)), 2)] for w, h in zip(mine, heard)]
def block(k, a, b): return {"a": round(a, 2), "b": round(b, 2), "words": words(k)}
out = {"will": [block("will/a", 6.32, 9.75), block("will/b", 10.0, 16.6)]}
choose = block("8a", at["8a"], at["8a"] + dur("8a") + .3); out["result"] = [choose]; out["words"] = [block("2c", at["2c"], 5.6), choose]
level = np.zeros(17 * 60)
for k in ("will/a", "will/b"):
    x, r = sf.read(wav(k)); h = r // 60
    for i in range(len(x) // h): level[int(at[k] * 60) + i] = np.sqrt(np.mean(x[i * h:(i + 1) * h] ** 2))
level = np.convolve(level / level.max(), np.ones(5) / 5, "same"); out["level"] = [round(float(min(1, v * 1.3)), 2) for v in level]
open("captions.js", "w").write("// Written by captions.py: [word, second it is spoken]\nwindow.CAPTIONS = " + json.dumps(out, ensure_ascii=False).replace("}, {", "},\n  {") + ";\n")
ts = lambda s: f"00:{int(s // 60):02}:{s % 60:06.3f}"
for name, first in (("captions.vtt", ["1a", "1b"]), ("captions-words.vtt", ["2a", "2b", "2c"])):
    keys = first + ["will/a", "will/b", "3a", "8a", "0a", "0b"]; o = ["WEBVTT", ""]
    for i, k in enumerate(keys):
        end = at[k] + dur(k) + .25
        if i + 1 < len(keys): end = min(end, at[keys[i + 1]] - .02)
        o += [f"{ts(at[k])} --> {ts(end)}", say(lines[k]), ""]
    open(name, "w").write("\n".join(o))
print(out["will"], out["words"])
