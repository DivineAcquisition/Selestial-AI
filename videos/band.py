"""The arrangement the short films share, on the instruments in sound.py: chords, bass, drums, a tune, effects, voice, mix.

A film's score.py makes a Band, adds effects to band.fx, and calls band.mix(). 120 BPM, a bar is 2 s.
  song   {second: (voicing, bass note)}, one chord a bar, from `start` to `home`
  soft   [(from, to)] with no drums     lift  [(from, to)] brighter, with a second octave     rest  half beats of silence before a change
"""
import numpy as np, sound
from sound import *
class Band:
    def __init__(s, end, song, start, drums, home, soft=(), lift=(), rest=(), tune=(), low=()):
        s.end, s.N = end, sound.start(end); s.fx = bus(); P, K, B, A, H, V = (bus() for _ in range(6)); inside = lambda t, r: any(a <= t < b for a, b in r); s.soft = lambda t: inside(t, soft); up = lambda t: inside(t, lift)
        for i, c in enumerate(low): put(P, filt(pad(c, 2.5), 700 + 330 * i), i * 2, .55 + .1 * i)
        for i in range(int((start - 1.2) / .25)):  # a clock that speeds up under the opening
            t = i * .25
            if t < start * .55 and i % 2: continue
            put(A, pluck([71, 76, 79, 76][i % 4] - (0 if t > 3.5 else 12), .5, .5 + t / 8), t, .10 + .02 * t, .5 * (-1) ** i)
        for t, (c, r) in song.items():
            q, u = s.soft(t), up(t); put(P, filt(pad(c + ([c[2] + 12] if u else []), 2.45), 1100 if q else 2900 if u else 2100), t, .74 if q else .78)
            if t < drums or q: put(B, bass(r, 1.9), t, .38)
            else: [put(B, bass(r + (12 if o in (.75, 1.75) and r < 36 else 0), d), t + o, .5) for o, d in ((0, .42), (.5, .15), (.75, .2), (1.25, .3), (1.5, .2), (1.75, .2))]
            for i, m in enumerate([c[2], c[4], c[3], c[4], c[2] + 12, c[4], c[3], c[3] + 12]):
                if q and i % 2: continue
                put(A, pluck(m + 12, .7, 1.0 if u else .7), t + i * .25, .19 * (1 if i % 3 == 0 else .7), .55 * np.sin(i * 2.1))
        s.beats = [t for t in np.arange(drums, home, .5) if not s.soft(t) and not any(a <= t < a + .5 for a in rest)]
        for t in s.beats:
            put(K, kick(), t, .82); put(H, hat(.045), t + .25, .22, .15); [put(H, shaker(), t + k * .125, .10 if k % 2 else .15, -.35) for k in range(4)]
            if int(round(t * 2)) % 2: put(H, clap(), t, .30)
        for a, b in soft: [put(H, filt(clap(), 1500, "high"), t, .14, .3) for t in np.arange(a + .5, b, 1.0)]
        for a in rest: [put(H, clap(), a + i / 12, .06 + .03 * i) for i in range(6)]
        for t, m in tune: put(V, bell(m, 1.8 if up(t) else 2.4), t, .125 if up(t) else .09, .2 if up(t) else -.25)
        c, r = song[max(song)]; root = 43  # home, on G
        put(P, filt(pad([43, 55, 59, 62, 67, 71], end - home + .2), 2600), home, .85); put(B, bass(root - 12, 2.6), home, .42); put(K, kick(), home, .7)
        for i in range(12): put(A, pluck([59, 62, 67][i % 3] + 12, .9, .8), home + i * .25, .15 * (1 - i / 14), .5 * (-1) ** i)
        for i, m in enumerate((67, 71, 74, 79, 83, 86)): put(V, bell(m, 2.4), home + 1 + i * .055, .12, -.5 + i * .2)
        s.parts = P, K, B, A, H, V
    # ---- effects by what they are for
    def cut(s, *ts, g=.6): [put(s.fx, whoosh(1.0, 260, 4600, .42), t - .25, g) for t in ts]
    def fly(s, *ts, g=.27): [put(s.fx, whoosh(.7, 500, 3800, .4), t, g) for t in ts]
    def tap(s, *ts):
        for t in ts: put(s.fx, popfx(320, 1.5, .09), t, .30); put(s.fx, click(), t, .22)
    def press(s, *ts): [put(s.fx, click(), t, .5) for t in ts]
    def pops(s, ts, f=460, step=50, g=.18): [put(s.fx, popfx(f + step * i), t, g, -.5 + i / max(1, len(ts) - 1)) for i, t in enumerate(ts)]
    def chime(s, t, *notes, g=.30, pan=0.0): put(s.fx, ding(*notes, gap=.085, d=1.2), t, g, pan)
    def cheer(s, t): s.chime(t, 79, 83, 86, 91, g=.32); put(s.fx, shimmer(1.7), t, .55); put(s.fx, popfx(980, 1.5, .08), t, .14)
    def pile(s, ts, fold):
        for i, t in enumerate(ts): p = -.7 + 1.4 * i / len(ts); put(s.fx, ding(int(rng.choice([79, 83, 86])), int(rng.choice([86, 91])), d=.5), t + .03, .20 if i < 5 else .15, p); put(s.fx, popfx(660 + 35 * i), t, .16, p)
        put(s.fx, rise(1.9), fold - 1.17, .42); put(s.fx, whoosh(.8, 250, 4200, .85), fold, .7); put(s.fx, boom(), fold + .73, .5); put(s.fx, whoosh(.6, 700, 8000, .85), fold + 1.23, .5); put(s.fx, boom(), fold + 1.73, .85); put(s.fx, shimmer(), fold + 1.76, 1.0)
    def mix(s, vo_at, fade, report, room_on_voice=.07):
        P, K, B, A, H, V = s.parts; vo = voice(vo_at); hall, room = ir(2.6, 5200), ir(.7, 6000); duck = pump(s.beats)
        music = (P * .62 + wet(P, hall) * .30) * duck + B * (.35 + .65 * duck) * .62 + K * .60 + H * .62 + wet(H, room) * .10 + A * .95 + delay(A, .375) * .6 + wet(A, hall) * .34 + V + delay(V, .375) * .5 + wet(V, hall) * .6
        speech = talking(vo); music *= (1 - .52 * np.clip(speech * 1.25, 0, 1))[:, None]; fx = (s.fx * .55 + wet(s.fx, hall) * .16) * (1 - .30 * np.clip(speech * 1.2, 0, 1))[:, None]
        v2 = np.stack([vo, vo], 1); out = music * .45 + fx * .80 + v2 * 1.75 + wet(v2, room) * room_on_voice; master(filt(out, 28, "high") * curve([(0, 1), (fade, 1), (s.end, 0)])[:, None])
        for a, b in zip(report, report[1:]): q = slice(int(a * SR), int(b * SR)); db = lambda x: round(20 * np.log10(np.sqrt(np.mean(x[q] ** 2)) + 1e-9), 1); print(f"{a:>2}-{b:<2} music {db(music*.45)}  fx {db(fx*.80)}  voice {db(v2*1.75)}")
# G major: (voicing, bass)
G, D, Em, C, Am, Dsus, Bm = ([43, 55, 59, 62, 67], 31), ([50, 54, 57, 62, 66], 38), ([52, 55, 59, 64, 67], 40), ([48, 55, 60, 64, 67], 36), ([45, 57, 60, 64, 67], 33), ([50, 55, 57, 62, 67], 38), ([47, 54, 59, 62, 66], 35)
LOW = ([52, 55, 59, 64], [48, 55, 60, 64], [45, 57, 60, 64], [50, 57, 62, 66])
def captions(lines, vo_at, out="captions"):
    """captions.vtt (web players) and captions.srt (Facebook) from the lines and their places."""
    import re, wave
    long = lambda k: (lambda w: w.getnframes() / w.getframerate())(wave.open(f"audio/voice/{k}.wav")); keys = sorted(vo_at, key=vo_at.get); cues = []
    for i, k in enumerate(keys):
        end = min(vo_at[k] + long(k) + .3, vo_at[keys[i + 1]] - .02 if i + 1 < len(keys) else 1e9); text = lines[k].replace("celestial dot i o, slash recruiter", "selestial.io/recruiter").replace("celestial dot i o", "selestial.io").replace("elestial dot I O", "elestial.io").replace("A I", "AI").replace("start on, ask me first.", "start on “Ask me first.”").replace("Celestial", "Selestial").replace("celestial", "selestial").replace("forty-nine dollars", "$49")
        parts = re.split(r"(?<=\.) (?=.{12})", text) if len(text) > 60 else [text]; t = vo_at[k]
        for p in parts: d = (end - vo_at[k]) * len(p) / sum(map(len, parts)); cues.append((t, t + d - (.02 if p != parts[-1] else 0), p)); t += d
    ts = lambda s, c: f"00:{int(s // 60):02}:{s % 60:06.3f}".replace(".", c)
    open(out + ".vtt", "w").write("WEBVTT\n\n" + "\n".join(f"{ts(a, '.')} --> {ts(b, '.')}\n{p}\n" for a, b, p in cues)); open(out + ".srt", "w").write("\n".join(f"{i + 1}\n{ts(a, ',')} --> {ts(b, ',')}\n{p}\n" for i, (a, b, p) in enumerate(cues))); print(len(cues), "captions")
