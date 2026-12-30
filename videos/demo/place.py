"""Places the voice: python place.py <folder of NN*.wav> <words.json>. One tone across every section, then vo.js: where each starts and each word falls."""
import glob, json, os, re, subprocess, sys, numpy as np, soundfile as sf
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "speaker")); from voice import finish, CHAIN
GAP = {"01hook": .9, "02lev": 1.5, "03meet": 2.6, "04morning": 1.7, "05sales": 2.6, "06dispatch": 2.8, "07quality": 2.7, "08care": 1.8, "09retention": 2.6, "10marketing": 1.9, "11prospector": 2.0, "12recruiter": 2.2, "13office": 2.6, "14control": 2.6, "15payoff": 2.6, "16cta": 2.2}
W = json.load(open(sys.argv[2])); parts, spans = [], []
for k in GAP:
    x, r = sf.read(f"{sys.argv[1]}/{k}.wav"); a = max(0, W[k][0][0] - .12); b = min(len(x) / r, W[k][-1][1] + .35); y = x[int(a * r):int(b * r)].copy(); n = int(.02 * r); y[:n] *= np.linspace(0, 1, n); y[-n * 6:] *= np.linspace(1, 0, n * 6)
    v = np.sqrt(np.mean(y[np.abs(y) > .01] ** 2)); parts.append(y * .1 / v); parts.append(np.zeros(int(.5 * r))); spans.append((k, a, len(y)))
z = finish(np.concatenate(parts), r); z = np.frombuffer(subprocess.run(["ffmpeg", "-v", "error", "-f", "f32le", "-ar", str(r), "-ac", "1", "-i", "-", "-af", CHAIN, "-f", "f32le", "-"], input=z.astype("<f4").tobytes(), capture_output=True, check=True).stdout, "<f4")
i, t, out = 0, 0, {}
for k, a, n in spans:
    t += GAP[k]; sf.write(f"audio/voice/{k}.wav", z[i:i + n], r, subtype="PCM_24"); out[k[2:]] = {"t": round(t, 3), "d": round(n / r, 3), "w": [[round(t + s - a, 2), round(t + e - a, 2), w] for s, e, w in W[k]]}; print(f"{k} {t:.2f} to {t + n / r:.2f}"); i += n + int(.5 * r); t += n / r
open("vo.js", "w").write("window.VO = " + json.dumps(out) + ";\n")
