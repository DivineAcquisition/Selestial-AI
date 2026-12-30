"""captions.vtt and captions.srt, from the words he says (vo.js), a line at a time and spelled as the brand is."""
import json
V = json.loads(open("vo.js").read().split("= ", 1)[1].rstrip(";\n")); KEYS = list(V)
lines, cur = [], []
for k in KEYS:
    for s, e, w in V[k]["w"]:
        w = w.replace("Celestial", "Selestial").replace("celestial", "selestial"); cur.append((s, e, w))
        if w[-1] in ".?" or len(" ".join(x[2] for x in cur)) > 40 and w[-1] in ",": lines.append(cur); cur = []
    if cur: lines.append(cur); cur = []
FIX = [("On -site", "On site"), ("10 at night", "ten at night"), ("same ours", "same hours"), ("selestial .io", "selestial.io"), ("sales answers", "Sales answers"), ("care answers", "Care answers"), ("them to sales", "them to Sales"), ("You opened", "You open"), ("of you, that's", "of you. That's"), ("6 PM, a cleaner", "6 PM, a cleaner"), ("6pm, a cleaner texts, I", "6 PM, a cleaner texts: I"), ("Selestial, your", "Selestial. Your")]
def text(l):
    x = " ".join(w for *_, w in l)
    for a, c in FIX: x = x.replace(a, c)
    return x
ts = lambda s, c: f"00:{int(s // 60):02}:{s % 60:06.3f}".replace(".", c); C_ = [(l[0][0], min(l[-1][1] + .35, lines[i + 1][0][0] - .02 if i + 1 < len(lines) else 1e9), text(l)) for i, l in enumerate(lines)]
C_ = [(a, e, x[0].upper() + x[1:] if i == 0 or C_[i - 1][2][-1] in ".?" else x) for i, (a, e, x) in enumerate(C_)]
open("captions.vtt", "w").write("WEBVTT\n\n" + "\n".join(f"{ts(a, '.')} --> {ts(e, '.')}\n{x}\n" for a, e, x in C_)); open("captions.srt", "w").write("\n".join(f"{i + 1}\n{ts(a, ',')} --> {ts(e, ',')}\n{x}\n" for i, (a, e, x) in enumerate(C_))); print(len(C_), "captions")
