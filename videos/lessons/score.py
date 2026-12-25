"""Voice, a quiet bed of music, and the sounds of clicks and cards. Writes build/<n>/mix.wav at -16 LUFS.

  python score.py 01

The music is the films' instruments (../sound.py) kept far under the voice, and it steps back again while she speaks.
"""
import json, os, sys; sys.path.append(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
from sound import *; import sound
n = sys.argv[1]; d = f"build/{n}"; L = json.load(open(f"{d}/timeline.json")); END = L["duration"]; N = sound.start(END + .05)
vo = np.zeros(N)
for v in L["vo"]:
    x, r = sf.read(f"{d}/voice/{v['file']}"); x = resample_poly(x, SR // 1000, r // 1000); i = int(v["t"] * SR); x = x[:N - i]
    vo[i:i + len(x)] += x / np.sqrt(np.mean(x[np.abs(x) > .02] ** 2)) * .12
vo = filt(vo, 80, "high"); vo = vo + .2 * filt(vo, 3200, "high", 1) - .1 * filt(vo, [220, 420], "band", 1)
lev = np.sqrt(np.maximum(filt(vo ** 2, 14, o=1), 1e-9)); vo = vo * np.minimum(1, (.13 / np.maximum(lev, 1e-4)) ** .5)
# ---- the bed: D major, 84 beats a minute, a chord for two bars. Nothing on it asks for attention.
BAR = 4 * 60 / 84; CH = [([50, 57, 62, 66, 69], 38), ([47, 57, 62, 66, 69], 35), ([43, 55, 59, 62, 69], 31), ([45, 57, 62, 64, 69], 33)]
P, A, B = bus(), bus(), bus(); cards = [(c["t"], c["t1"]) for c in L["cards"]]; lift = lambda t: any(a - .5 <= t < b for a, b in cards)
t, i = 0.0, 0
while t < END - .5:
    c, r = CH[i % 4]; put(P, filt(pad(c, 2 * BAR + .5), 1500 if lift(t) else 1050), t, .6); put(B, bass(r, 2 * BAR - .3) , t, .16)
    for k in range(16):
        u = t + k * BAR / 8
        if u > END - 2.4 or (k * 7 + i * 3) % 5 in (1, 3): continue
        put(A, pluck([c[2], c[4], c[3], c[4] + 12, c[2] + 12, c[3]][(k * 5 + i) % 6] + 12, 1.1, .45), u, .11 if k % 4 == 0 else .07, .5 * np.sin(k * 2.1 + i))
    t += 2 * BAR; i += 1
bed = P + A + .7 * B; bed = bed + .3 * wet(bed, ir(2.4, 4200)); bed *= curve([(0, 0), (.4, 1), (max(1, END - 2.2), 1), (END, 0)])[:, None]
lvl = np.array([1.0 if lift(x) else .62 for x in np.arange(0, END + .1, .05)]); lvl = np.interp(np.arange(N) / SR, np.arange(len(lvl)) * .05, np.convolve(np.pad(lvl, 14, mode="edge"), np.ones(29) / 29, "valid"))
bed *= (lvl * (1 - .5 * talking(vo)))[:, None]
# ---- sounds: only for what the viewer sees happen
FX = bus()
for c in L["clicks"]: put(FX, click(), c["t"], .5); put(FX, popfx(520, 1.3, .08), c["t"] + .01, .05)
for i, k in enumerate(L["keys"]): put(FX, filt(click(), 2600 + 500 * (i % 3)), k, .13)
for i, c in enumerate(L["cards"]):
    if i: put(FX, whoosh(1.0, 240, 3600, .45), c["t"] - .25, .32)
    if c is not L["cards"][-1]: put(FX, whoosh(.9, 240, 3000, .5), c["t1"] - .5, .24)
for r in L["rings"]:
    if r.get("label"): put(FX, ding(81, 86, d=.6), r["t"] + .18, .035)
put(FX, shimmer(2.2), .25, .28); put(FX, ding(74, 78, 81, 86, d=1.6), max(0, END - 2.5), .07)
FX = FX + .12 * wet(FX, ir(1.1, 6000))
V = np.stack([vo, vo], 1); V = V + .035 * wet(V, ir(.5, 5000)); rms = lambda x: np.sqrt(np.mean(x ** 2)); on = talking(vo) > .5
bed *= rms(V[on]) * 10 ** (-23 / 20) / rms(bed[on])
mix = V + bed + FX * .55; sf.write(f"{d}/pre.wav", mix * .5, SR, subtype="PCM_24"); g = -16 - loud(f"{d}/pre.wav")
subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", f"{d}/pre.wav", "-af", f"volume={g:.2f}dB,aresample=192000,alimiter=limit=0.84:attack=3:release=80:level=false,aresample={SR}", "-c:a", "pcm_s16le", f"{d}/mix.wav"], check=True); os.remove(f"{d}/pre.wav")
print("mix", loud(f"{d}/mix.wav"), "LUFS", round(END, 1), "s")
