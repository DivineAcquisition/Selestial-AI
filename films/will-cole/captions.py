"""The words on screen, timed one by one, from the voice lines, Will's recordings and times.py.

  pip install soundfile faster-whisper && python captions.py
Writes captions.js (on-screen words for every version) and one .vtt file for each.
"""
import json, re, numpy as np, soundfile as sf
from faster_whisper import WhisperModel
from times import times
lines = dict(re.findall(r'\("(\d\w)", "([^"]+)", [\d.]+\)', open("voice.py").read()))
wav = lambda k: f"audio/{k}.wav" if "/" in k else f"audio/voice/{k}.wav"
dur = lambda k: sf.info(wav(k)).duration
lines["will/a"] = "Hello, my name is Will Cole. I'm the owner of Mean Cleaning and Restoration."
lines["will/b"] = "One of the platforms that he uses is Celestial, which is very effective to helping you grow your business and also acquiring the customers that you need."
say = lambda s: s.replace("Celestial", "Selestial").replace("A.I.", "AI").replace("'", "\u2019")
model = WhisperModel("base.en", device="cpu", compute_type="int8"); heard = {}
def words(k, at):
    if k not in heard:
        x, r = sf.read(wav(k), dtype="float32"); n = int(len(x) * 16000 / r); x = np.interp(np.arange(n) * r / 16000, np.arange(len(x)), x).astype("float32")
        w = [w for s in model.transcribe(x, word_timestamps=True, language="en")[0] for w in s.words]; mine = say(lines[k]).split()
        assert len(w) == len(mine), (k, [h.word for h in w]); heard[k] = [[m, float(max(h.start, h.end - .6))] for m, h in zip(mine, w)]
    return [[w, round(at + t, 2)] for w, t in heard[k]]
out = {}
for cut in ("result", "words", "feed"):
    at = times(cut); reel = [{"a": at["8a"], "b": round(at["8a"] + dur("8a") + .3, 2), "words": words("8a", at["8a"])}]
    for k, cuts in (("will/a", (6,)), ("will/b", (9, 13, 19))):  # two lines on screen at a time, split where he breathes
        if k not in at: continue
        w = words(k, at[k]); parts = [w[a:b] for a, b in zip((0, *cuts), (*cuts, len(w)))]
        for i, p in enumerate(parts):
            end = parts[i + 1][0][1] - .08 if i + 1 < len(parts) else at[k] + dur(k) - (.05 if k == "will/a" else 0)
            # "he" is Malik, named a sentence earlier in the video: say so, in brackets, because the ad starts after it
            p = [x for w0 in p for x in ([w0, ["[Malik]", w0[1]]] if w0[0] == "he" else [["<em>Selestial,</em>", w0[1]]] if w0[0] == "Selestial," else [w0])]
            reel.append({"will": 1, "a": round(max(at[k] - .05, p[0][1] - .06), 2), "b": round(end, 2), "words": p})
    out[cut] = sorted(reel, key=lambda c: c["a"])
open("captions.js", "w").write("// Written by captions.py: [word, second it is spoken]\nwindow.CAPTIONS = " + json.dumps(out, ensure_ascii=False).replace("}, {", "},\n  {") + ";\n")
ts = lambda s: f"00:{int(s // 60):02}:{s % 60:06.3f}"
for name, cut in (("captions.vtt", "result"), ("captions-words.vtt", "words"), ("captions-feed.vtt", "feed")):
    at = times(cut); keys = list(at); o = ["WEBVTT", ""]
    for i, k in enumerate(keys):
        end = at[k] + dur(k) + .25
        if i + 1 < len(keys): end = min(end, at[keys[i + 1]] - .02)
        o += [f"{ts(at[k])} --> {ts(end)}", say(lines[k]).replace("that he uses", "that he [Malik] uses"), ""]
    open(name, "w").write("\n".join(o))
print(json.dumps(out["result"], ensure_ascii=False))
