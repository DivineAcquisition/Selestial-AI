"""The captions file of a reel, from the words he says."""
def write(W, path="captions.srt"):
    ts = lambda s: f"00:{int(s // 60):02d}:{s % 60:06.3f}".replace(".", ","); cues = []; g = []
    for i, (a, e, w) in enumerate(W):
        g.append((a, e, w)); n = W[i + 1] if i + 1 < len(W) else None
        if n is None or w[-1] in ".," and len(g) > 2 or len(" ".join(x[2] for x in g)) > 34: cues.append((g[0][0], (n[0] - .02) if n and n[0] - e < .5 else e + .2, " ".join(x[2] for x in g).replace("7 day", "7-day"))); g = []
    open(path, "w").write("\n".join(f"{i + 1}\n{ts(a)} --> {ts(e)}\n{w}\n" for i, (a, e, w) in enumerate(cues))); print(len(cues), "captions")
