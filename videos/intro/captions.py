"""Writes captions.vtt from the voice lines and their places in score.py."""
import re, soundfile as sf
src = open("voice.py").read(); lines = dict(re.findall(r'\("(s\w+)","([^"]+)"\)', src))
at = {k: float(v) for k, v in re.findall(r'"(s\d\w?)": ([\d.]+)', open("score.py").read())}
ts = lambda s: f"00:{int(s // 60):02}:{s % 60:06.3f}"
out = ["WEBVTT", ""]; keys = list(at)
for i, k in enumerate(keys):
    end = at[k] + sf.info(f"audio/voice/{k}.wav").duration + .25
    if i + 1 < len(keys): end = min(end, at[keys[i + 1]] - .02)
    out += [f"{ts(at[k])} --> {ts(end)}", lines[k].replace("Celestial", "Selestial"), ""]
open("captions.vtt", "w").write("\n".join(out)); print("\n".join(out[:12]))
