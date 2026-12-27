"""Cuts pauses, fillers and restarts out of a take so that nobody sees or hears the joins.
python smooth.py <plan.json> <recording.mp4> <matte.mkv> <voice.wav> <words.json> <out folder>
plan: start, end; pauses [from, to, seconds to leave]; words [from, to] to take out; all in the recording's time.
In a pause it cuts where the picture before and after match best. Across every join the picture is morphed (optical flow, both sides still moving)
and the sound crossfaded. Writes take.mkv, matte.mkv, voice.wav, words.json and joins.json in the new time: edit.py then keeps all of it."""
import json, subprocess, sys
import cv2, numpy as np, soundfile as sf
FPS, W, H, M = 60, 720, 1280, 10  # M: frames a morph lasts
def reader(path, pix, n): return subprocess.Popen(["ffmpeg", "-v", "error", "-i", path, "-vf", f"fps={FPS}", "-pix_fmt", pix, "-f", "rawvideo", "-"], stdout=subprocess.PIPE, bufsize=n * 4)
def small(path):  # every frame, small and grey, to compare poses
    q = subprocess.run(["ffmpeg", "-v", "error", "-i", path, "-vf", f"fps={FPS},scale=90:160,format=gray", "-f", "rawvideo", "-"], capture_output=True, check=True).stdout
    return np.frombuffer(q, np.uint8).reshape(-1, 160, 90).astype(np.float32)
def choose(P, s):
    cuts = []; far = lambda a, b: float(np.abs(s[min(a, len(s) - 1)] - s[min(b, len(s) - 1)]).mean())
    for a, b, leave in P.get("pauses", []):
        D = round((b - a - leave) * FPS); lo, hi = round((a + .05) * FPS), round((b - .05) * FPS) - D
        if D < 2: continue
        x = min(range(lo, max(lo, hi) + 1), key=lambda k: far(k, k + D)); cuts.append((x, x + D, far(x, x + D), "pause"))
    for a, b in P.get("words", []):
        best = min(((far(x, y), x, y) for x in range(round(a * FPS) - 1, round(a * FPS) + 2) for y in range(round(b * FPS) - 1, round(b * FPS) + 2))); cuts.append((best[1], best[2], best[0], "words"))
    return sorted(cuts)
dis = cv2.DISOpticalFlow_create(cv2.DISOPTICAL_FLOW_PRESET_MEDIUM); GX, GY = np.meshgrid(np.arange(W, dtype=np.float32), np.arange(H, dtype=np.float32))
def flow(a, b):
    g = [cv2.resize(cv2.cvtColor(q, cv2.COLOR_RGB2GRAY), (W // 2, H // 2)) for q in (a, b)]; f = dis.calc(g[0], g[1], None); return cv2.GaussianBlur(cv2.resize(f, (W, H)) * 2, (0, 0), 3)
warp = lambda im, f, k: cv2.remap(im, GX - f[..., 0] * k, GY - f[..., 1] * k, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
def morph(a, b, ma, mb, t):
    ab, ba = flow(a, b), flow(b, a); k = t * t * (3 - 2 * t); mix = lambda p, q: cv2.addWeighted(p, 1 - k, q, k, 0)
    return mix(warp(a, ab, k), warp(b, ba, 1 - k)), mix(warp(ma, ab, k), warp(mb, ba, 1 - k))
if __name__ == "__main__":
    plan, video, matte, voice, words, out = sys.argv[1:7]; P = json.load(open(plan)); s = small(video); cuts = choose(P, s); A, Z = round(P["start"] * FPS), round(P["end"] * FPS)
    keep = []; at = A
    for x, y, d, kind in cuts: keep.append((at, x)); at = y
    keep.append((at, Z)); joins = []; n = 0
    for (a, b), c in zip(keep, cuts): n += b - a; joins.append({"at": round(n / FPS, 3), "gone": round((c[1] - c[0]) / FPS, 2), "far": round(c[2], 1), "kind": c[3], "from": round(c[0] / FPS, 2)})
    total = sum(b - a for a, b in keep); print(f"{len(cuts)} joins, {(Z - A) / FPS:.1f} s -> {total / FPS:.1f} s"); json.dump(joins, open(out + "/joins.json", "w"), indent=0)
    # sound: equal-power crossfades, longer in a pause than inside a sentence
    x, r = sf.read(voice); k = r // FPS; y = np.zeros(total * k + r); pos = 0; f0 = 0
    for i, (a, b) in enumerate(keep):
        f1 = 0 if i == len(cuts) else int((.03 if cuts[i][3] == "pause" else .014) * r); p = np.pad(x, (0, r))[a * k - f0 // 2:b * k + f1 // 2 + f1 % 2].copy()
        if f0: p[:f0] *= np.sin(np.linspace(0, np.pi / 2, f0))
        if f1: p[-f1:] *= np.cos(np.linspace(0, np.pi / 2, f1))
        o = pos * k - f0 // 2; y[max(0, o):o + len(p)] += p[max(0, -o):]; pos += b - a; f0 = f1
    sf.write(out + "/voice.wav", y[:total * k], r, subtype="PCM_24")
    def film(t):
        n = 0
        for a, b in keep:
            if t * FPS < b: return (n + max(0, t * FPS - a)) / FPS
            n += b - a
        return n / FPS
    gone = lambda a, b: any(kd == "words" and x / FPS - .06 <= (a + b) / 2 <= y / FPS for x, y, _, kd in cuts) or b < P["start"] or (a + b) / 2 > P["end"]
    json.dump([[round(film(a), 2), round(max(film(b), film(a) + .06), 2), w] for a, b, w in json.load(open(words)) if not gone(a, b) and w not in P.get("drop", [])], open(out + "/words.json", "w"))
    # picture: what each new frame shows, and the other side of a join near it
    src = [q for a, b in keep for q in range(a, b)]; other = {}; n = 0
    for (a, b), (c, d) in zip(keep, keep[1:]):
        n += b - a
        for j in range(-M // 2, M // 2): other[n + j] = (b + j, c + j, (j + M // 2 + .5) / M)
    last = max(max(src), *(max(v[:2]) for v in other.values())); need = {}
    for i, q in enumerate(src): need.setdefault(q, 0)
    use = {}
    for i, q in enumerate(src):
        for z in (other[i][:2] if i in other else (q,)): use[z] = max(use.get(z, 0), i)
    V, G = reader(video, "rgb24", W * H * 3), reader(matte, "gray", W * H); bank = {}; done = 0
    enc = lambda pix, name, *q: subprocess.Popen(["ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", pix, "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-", *q, out + "/" + name], stdin=subprocess.PIPE)
    ev, em = enc("rgb24", "take.mkv", "-c:v", "libx264", "-preset", "ultrafast", "-crf", "8", "-pix_fmt", "yuv444p"), enc("gray", "matte.mkv", "-c:v", "ffv1"); f = -1
    def get(z):
        global f
        while f < z:
            v, g = V.stdout.read(W * H * 3), G.stdout.read(W * H)
            if len(v) < W * H * 3: break
            f += 1; g = g if len(g) == W * H else bank[max(bank)][1].tobytes()
            if f in use: bank[f] = (np.frombuffer(v, np.uint8).reshape(H, W, 3), np.frombuffer(g, np.uint8).reshape(H, W))
        return bank[min(z, max(bank))]
    for i, q in enumerate(src):
        if i in other: a, b, t = other[i]; (pa, ma), (pb, mb) = get(a), get(b); p, m = morph(pa, pb, ma, mb, t)
        else: p, m = get(q)
        ev.stdin.write(p.tobytes()); em.stdin.write(m.tobytes())
        for z in [z for z in bank if use[z] < i]: del bank[z]
    for e in (ev, em): e.stdin.close(); e.wait()
    print("frames", len(src))
