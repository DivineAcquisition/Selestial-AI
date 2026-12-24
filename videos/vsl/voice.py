"""Voiceover for the product film, line by line, with Kokoro (Apache-2.0, runs offline).

  pip install kokoro-onnx soundfile numpy
  python voice.py <models dir holding kokoro-v1.0.onnx and voices-v1.0.bin> [voice] [speed] [only these lines…]

"Celestial" is on purpose: it is how the voice should read "Selestial" (tutorials/voice/voice.json).
Writes audio/voice/<line>.wav; score.py places them.
"""
import os, sys, numpy as np, soundfile as sf
from kokoro_onnx import Kokoro
M = sys.argv[1]; k = Kokoro(f"{M}/kokoro-v1.0.onnx", f"{M}/voices-v1.0.bin")
L = [
    ("a1", "You started a cleaning company."), ("a2", "Somehow, you became the whole office."),
    ("b1", "Meet Celestial."), ("b2", "An AI office team, built for cleaning companies."), ("b3", "This is your whole office, on one screen."),
    ("c1", "A new customer texts."), ("c2", "Sales writes back with a quote, priced from your own rates."), ("c3", "You tap approve, and it's sent."),
    ("c4", "Nora accepts on her phone, and picks a time."), ("c5", "Booked."), ("c6", "And she's on your calendar. Date, price, and cleaner, all set."),
    ("d1", "Then, tomorrow's cleaner can't make it."), ("d2", "Dispatch finds someone who's free, trained, and covers that area. And texts the offer."), ("d3", "Covered. And you never picked up the phone."),
    ("q1", "On the day, your cleaner checks off every room."), ("q2", "Quality holds the visit to your standard."), ("q3", "One photo's missing. So it asks for it."), ("q4", "Now it's all there, and you close the visit."),
    ("r1", "After a first clean, Retention asks how it went."), ("r2", "Five stars."), ("r3", "So it lines up a regular plan, for Sales to offer."),
    ("e1", "Recruiter answers applicants, and schedules interviews."), ("e2", "Care answers customers, straight from the visit record."),
    ("m1", "Got open days to fill?"), ("m2", "Marketing writes the campaign. The offer, the ads, the keywords."), ("m3", "Nothing runs until you say so."),
    ("f1", "And you're always in charge."), ("f2", "Anything a customer or cleaner would see waits for your okay. You loosen it, when you're ready."),
    ("g1", "And at the end of the month, it's all in one place."), ("g2", "What came in, and which work it came from."),
    ("h1", "So, stop being the office."), ("h2", "Get back to running your company."), ("h3", "Book a call, at celestial dot i o."),
]
voice = sys.argv[2] if len(sys.argv) > 2 else "af_heart"; speed = float(sys.argv[3]) if len(sys.argv) > 3 else 1.03
os.makedirs("audio/voice", exist_ok=True); total = 0
for i, text in L:
    if sys.argv[4:] and i not in sys.argv[4:]: continue
    a, sr = k.create(text, voice=voice, speed=speed, lang="en-us"); on = np.where(np.abs(a) > .01)[0]
    a = a[max(0, on[0] - int(.02 * sr)):on[-1] + int(.12 * sr)]; a[-int(.05 * sr):] *= np.linspace(1, 0, int(.05 * sr))
    sf.write(f"audio/voice/{i}.wav", a, sr); total += len(a) / sr; print(i, round(len(a) / sr, 2), text)
print(voice, "total", round(total, 1))
