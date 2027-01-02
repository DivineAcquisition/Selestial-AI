"""The cut: which parts of the recording are kept, in order, for sound and picture alike.
python edit.py <film folder> <recording.mp4> <matte.mkv> <cleaned voice.wav> <words.json, [start, end, word] in the recording's time>
Writes audio/voice/take.wav, words.js (words in the film's time), footage/room (jpg) and footage/cut (webp, the speaker without the room).
--sound: only the voice and the words. footage/ and audio/ stay out of the repository: they are the owner's face and voice."""
import json, os, subprocess, sys
import numpy as np, soundfile as sf
FPS = 60
CUT = json.load(open(os.path.join(sys.argv[1], "cut.json")))  # keep: [from, to] seconds of the recording, in order; hold: frames kept after the last word; captions: words shown another way; skip: seconds of stumbles left out of the captions
KEEP = [(round(a * FPS), round(b * FPS)) for a, b in CUT["keep"]]; HOLD = CUT["hold"]; FIX = CUT.get("captions", {})
def film_time(t):
    at = 0
    for a, b in KEEP:
        if t < b / FPS + .06: return at / FPS + max(0, t - a / FPS)
        at += b - a
    return at / FPS
if __name__ == "__main__":
    video, matte, voice, words = map(os.path.abspath, sys.argv[2:6]); os.chdir(sys.argv[1])
    x, r = sf.read(voice); f = int(.008 * r); ramp = np.linspace(0, 1, f); parts = []
    for a, b in KEEP: p = x[a * r // FPS:b * r // FPS].copy(); p[:f] *= ramp; p[-f:] *= ramp[::-1]; parts.append(p)
    os.makedirs("audio/voice", exist_ok=True); y = np.concatenate(parts); sf.write("audio/voice/take.wav", y / np.abs(y).max() * .8, r, subtype="PCM_16")
    out, W = [], json.load(open(words)); skip = [i for i, w in enumerate(W) if not any(a / FPS - .3 <= w[0] and a / FPS - .02 <= (w[0] + w[1]) / 2 <= b / FPS + .02 for a, b in KEEP) or any(a <= w[0] < b for a, b in CUT.get("skip", []))]
    for i, (a, b, w) in enumerate(W):
        if i in skip: continue
        k = w.strip(".,").lower(); out.append([round(film_time(a), 2), round(film_time(b), 2), w.replace(w.strip(".,"), FIX.get(k, w.strip(".,")))])
    open("words.js", "w").write("window.WORDS = " + json.dumps(out) + ";\n")
    if "--sound" in sys.argv: sys.exit()
    last = KEEP[-1][1]; spans = KEEP[:-1] + [(KEEP[-1][0], last + HOLD)]; sel = "+".join(f"between(n\\,{a}\\,{b - 1})" for a, b in spans)
    look = "hflip,hqdn3d=1.6:1.4:3:3,scale=1080:1920:flags=lanczos,unsharp=5:5:.7:5:5:0,eq=contrast=1.05:saturation=1.05:gamma=1.04"
    for d in ("footage/room", "footage/cut"): os.makedirs(d, exist_ok=True)
    total = sum(b - a for a, b in spans); have = len(os.listdir("footage/cut")) - 1 if "--resume" in sys.argv else 0; jobs = 4; edges = [have + (total - have) * i // jobs for i in range(jobs + 1)]
    run = [subprocess.Popen(["ffmpeg", "-v", "error", "-y", "-threads", "1", "-i", video, "-threads", "1", "-i", matte, "-filter_complex",
        f"[0]fps={FPS},select={sel},select=between(n\\,{p}\\,{q - 1}),setpts=N/{FPS}/TB,{look},split[a][b];[1]select={sel},select=between(n\\,{p}\\,{q - 1}),setpts=N/{FPS}/TB,hflip,scale=1080:1920:flags=bicubic,lut=y='clip((val-26)*1.13\\,0\\,255)'[m];[b][m]alphamerge[c];[a]format=yuvj420p[r]",
        "-map", "[r]", "-q:v", "3", "-start_number", str(p + 1), "footage/room/%05d.jpg", "-map", "[c]", "-c:v", "libwebp", "-quality", "88", "-compression_level", "1", "-start_number", str(p + 1), "footage/cut/%05d.webp"]) for p, q in zip(edges, edges[1:])]
    assert not any(p.wait() for p in run)
    print(len(os.listdir("footage/room")), len(os.listdir("footage/cut")), round(len(y) / r, 2), "s")
