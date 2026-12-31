"""captions.vtt and captions.srt, from the words he says (vo.js), a line at a time and spelled as the brand is. `captions.py 2` does the second cut."""
import json, sys
CUT = sys.argv[1] if len(sys.argv) > 1 else ""
V = json.loads(open(f"vo{CUT}.js").read().split("= ", 1)[1].rstrip(";\n")); KEYS = list(V)
lines, cur = [], []
for k in KEYS:
    for s, e, w in V[k]["w"]:
        w = w.replace("Celestial", "Selestial").replace("celestial", "selestial"); cur.append((s, e, w))
        if w[-1] in ".?" or len(" ".join(x[2] for x in cur)) > 40 and w[-1] in ",": lines.append(cur); cur = []
    if cur: lines.append(cur); cur = []
FIX = [("On -site", "On site"), ("10 at night", "ten at night"), ("same ours", "same hours"), ("selestial .io", "selestial.io"), ("sales answers", "Sales answers"), ("care answers", "Care answers"), ("them to sales", "them to Sales"), ("You opened", "You open"), ("of you, that's", "of you. That's"), ("6 PM, a cleaner", "6 PM, a cleaner"), ("6pm, a cleaner texts, I", "6 PM, a cleaner texts: I"), ("Selestial, your", "Selestial. Your")] + ([("quality asks", "Quality asks"), ("and prospector", "and Prospector"), ("sales picks", "Sales picks"), ("6pm, Joe texts you.", "6 PM, Jo texts you:"), ("actually book jobs", "actually booked jobs"), ("Ask Me First", "Ask me first"), ("Act and Notify Me", "Act and notify me"), ("anymore!", "anymore."), ("sends back.", "sends back:"), ("It says, we", "It says: we"), ("at 9 at night", "at nine at night"), ("like you text a friend", "like you’d text a friend"), ("It's 10 at", "It's ten at"), ("launch is", "Launch is"), ("Operate is $299 and", "Operate is $299, and"), ("just starting out, Launch", "just starting out? Launch"), ("Just starting out, Launch", "Just starting out? Launch"), ("sales, dispatch, and recruiter.", "Sales, Dispatch, and Recruiter."), ("a 7 day free trial", "a 7-day free trial"), ("adds care, retention", "adds Care, Retention"), ("Retention, marketing", "Retention, Marketing"), ("quality, and prospector.", "Quality, and Prospector."), ("Marketing, quality,", "Marketing, Quality,"), ("covers launch, twice, and", "covers Launch, twice. And"), ("covers operate with", "covers Operate, with")] if CUT else [])
def text(l):
    x = " ".join(w for *_, w in l)
    for a, c in FIX: x = x.replace(a, c)
    return x
ts = lambda s, c: f"00:{int(s // 60):02}:{s % 60:06.3f}".replace(".", c); C_ = [(l[0][0], min(l[-1][1] + .35, lines[i + 1][0][0] - .02 if i + 1 < len(lines) else 1e9), text(l)) for i, l in enumerate(lines)]
C_ = [(a, e, x[0].upper() + x[1:] if i == 0 or C_[i - 1][2][-1] in ".?" else x) for i, (a, e, x) in enumerate(C_)]
open(f"captions{CUT}.vtt", "w").write("WEBVTT\n\n" + "\n".join(f"{ts(a, '.')} --> {ts(e, '.')}\n{x}\n" for a, e, x in C_)); open(f"captions{CUT}.srt", "w").write("\n".join(f"{i + 1}\n{ts(a, ',')} --> {ts(e, ',')}\n{x}\n" for i, (a, e, x) in enumerate(C_))); print(len(C_), "captions")
