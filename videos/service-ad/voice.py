"""The service ad's voiceover.  python voice.py <models dir> [lines…]   (see ../speech.py)"""
import os, sys; sys.path.append(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
LINES = {
    "a1": "You don't need another app.", "a2": "You need the work done.",
    "b1": "Meet Celestial. An AI office team, built for cleaning companies.", "b2": "It does the work. You run the company.",
    "c1": "Someone asks for a price?", "c2": "Sales writes back with a quote, from your own rates.", "c3": "They say yes, on their phone. Booked.",
    "d1": "A cleaner calls out?", "d2": "Dispatch finds who's free, trained, and covers that area. And texts the offer.", "d3": "Covered.",
    "e1": "After the clean, Quality checks the visit against your standard, and asks for what's missing.",
    "f1": "Need people? Recruiter answers applicants, and books the interviews.",
    "g1": "And you're always in charge.", "g2": "Anything a customer or cleaner would see waits for your okay, until you say otherwise.",
    "h1": "Getting started? We plan it with you, on a call.", "h2": "Your prices. Your rules. Your clients.",
    "i1": "So, stop being the office.", "i2": "Book a call, at celestial dot i o.",
}
if __name__ == "__main__": from speech import speak; speak(LINES)
