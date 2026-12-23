"""captions.vtt from the voice lines and their places in score.py.  python captions.py"""
import re, wave
lines = dict(re.findall(r'\("(\w\d)", "([^"]+)"\)', open("voice.py").read())); at = {k: float(v) for k, v in re.findall(r'"(\w\d)": ([\d.]+)', open("score.py").read())}
long = lambda k: (lambda w: w.getnframes() / w.getframerate())(wave.open(f"audio/voice/{k}.wav"))
ts = lambda s: f"00:{int(s // 60):02}:{s % 60:06.3f}"; out = ["WEBVTT", ""]; keys = sorted(at, key=at.get)
for i, k in enumerate(keys):
    end = min(at[k] + long(k) + .3, at[keys[i + 1]] - .02 if i + 1 < len(keys) else 1e9); text = lines[k].replace("celestial dot i o", "selestial.io").replace("Celestial", "Selestial")
    parts = re.split(r"(?<=\.) ", text) if len(text) > 60 else [text]; t = at[k]  # long lines are shown a sentence at a time
    for p in parts: d = (end - at[k]) * len(p) / sum(map(len, parts)); out += [f"{ts(t)} --> {ts(t + d - (.02 if p != parts[-1] else 0))}", p, ""]; t += d
open("captions.vtt", "w").write("\n".join(out)); print(len(keys), "lines")
