"""Places the voice: python place.py <folder of NN*.wav> <words.json> [2]. One tone across every section, then vo.js (vo2.js for the second script): where each starts and each word falls."""
import glob, json, os, re, subprocess, sys, numpy as np, soundfile as sf
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "speaker")); from voice import finish, CHAIN
GAP = {"01hook": .9, "02lev": 1.5, "03meet": 2.6, "04morning": 1.7, "05sales": 2.6, "06dispatch": 2.8, "07quality": 2.7, "08care": 1.8, "09retention": 2.6, "10marketing": 1.9, "11prospector": 2.0, "12recruiter": 2.2, "13office": 2.6, "14control": 2.6, "15payoff": 2.6, "16cta": 2.2}
CUT = sys.argv[3] if len(sys.argv) > 3 else ""; TEMPO = 1.08 if CUT else 1
if CUT: GAP = dict(zip("01hook 02lev 03ask 04meet 05morning 06robot 07sales 08dispatch 09quality 10care 11retention 12marketing 13prospector 14recruiter 15office 16control 17payoff 18try 19plans 20math 21secure 22close".split(), (.5, .9, 1.1, .8, .9, 1.0, 1.7, 2.1, 1.7, 1.5, 1.7, 1.5, 1.5, 1.5, 1.2, 1.2, 1.2, 1.2, .9, 1.1, 1.3, 1.3)))
def tighten(x, r, words, keep=.44):
    """Silences longer than `keep` seconds are cut down to it, and the words after them move up."""
    h = int(.01 * r); e = np.array([np.sqrt(np.mean(x[i:i + h] ** 2)) for i in range(0, len(x) - h, h)]); q = e < .012 * np.percentile(e, 95) + 2e-4; cuts, i = [], 0
    while i < len(q):
        j = i
        while j < len(q) and q[j]: j += 1
        if (j - i) * .01 > keep and i and j < len(q): cuts.append(((i * .01 + keep / 2), (j * .01 - keep / 2)))
        i = max(j, i + 1)
    out, p, n = [], 0, int(.008 * r)
    for a, b in cuts: y = x[p:int(a * r)].copy(); y[-n:] *= np.linspace(1, 0, n); out.append(y); p = int(b * r)
    shift = lambda t: t - sum(min(max(t - a, 0), b - a) for a, b in cuts)
    return np.concatenate(out + [x[p:]]), [[shift(a), max(shift(b), shift(a) + .05), w] for a, b, w in words]
W = json.load(open(sys.argv[2])); parts, spans = [], []
for k in GAP:
    x, r = sf.read(f"{sys.argv[1]}/{k}.wav")
    if CUT: x = np.frombuffer(subprocess.run(["ffmpeg", "-v", "error", "-i", f"{sys.argv[1]}/{k}.wav", "-af", f"atempo={TEMPO}", "-ac", "1", "-f", "f32le", "-"], capture_output=True, check=True).stdout, "<f4").astype(float); W[k] = [[a / TEMPO, b / TEMPO, w] for a, b, w in W[k]]; x, W[k] = tighten(x, r, W[k])
    a = max(0, W[k][0][0] - .12); b = min(len(x) / r, W[k][-1][1] + .35); y = x[int(a * r):int(b * r)].copy(); n = int(.02 * r); y[:n] *= np.linspace(0, 1, n); y[-n * 6:] *= np.linspace(1, 0, n * 6)
    v = np.sqrt(np.mean(y[np.abs(y) > .01] ** 2)); parts.append(y * .1 / v); parts.append(np.zeros(int(.5 * r))); spans.append((k, a, len(y)))
z = finish(np.concatenate(parts), r); z = np.frombuffer(subprocess.run(["ffmpeg", "-v", "error", "-f", "f32le", "-ar", str(r), "-ac", "1", "-i", "-", "-af", CHAIN, "-f", "f32le", "-"], input=z.astype("<f4").tobytes(), capture_output=True, check=True).stdout, "<f4")
i, t, out = 0, 0, {}; os.makedirs(f"audio/voice{CUT}", exist_ok=True)
for k, a, n in spans:
    t += GAP[k]; sf.write(f"audio/voice{CUT}/{k}.wav", z[i:i + n], r, subtype="PCM_24"); out[k[2:]] = {"t": round(t, 3), "d": round(n / r, 3), "w": [[round(t + s - a, 2), round(t + e - a, 2), w] for s, e, w in W[k]]}; print(f"{k} {t:.2f} to {t + n / r:.2f}"); i += n + int(.5 * r); t += n / r
open(f"vo{CUT}.js", "w").write(f"window.VO{CUT} = " + json.dumps(out) + ";\n")
