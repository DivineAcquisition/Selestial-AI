"""The Recruiter ad's voiceover.  python voice.py <models dir> [lines…]   (see ../speech.py)"""
import os, sys; sys.path.append(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
LINES = {
    "a1": "Hiring cleaners shouldn't be your second job.",
    "b1": "Applications in your inbox.", "b2": "Texts at dinner.", "b3": "Interviews nobody booked.",
    "c1": "This is Recruiter.", "c2": "An AI hiring agent for cleaning companies.",
    "d1": "Applicants apply from one link.", "e1": "It checks every answer against what you need.",
    "f1": "They pick an interview time.", "f2": "Booked.", "g1": "You approve the offer. They accept on their phone.",
    "h1": "And it tracks onboarding, until they're ready for their first job.",
    "i1": "You make every hiring decision.", "i2": "Recruiter does the chasing.", "j1": "And there's a whole team behind it, when you're ready.",
    "k1": "Recruiter is forty-nine dollars a month.", "k2": "Get yours today.",
}
if __name__ == "__main__": from speech import speak; speak(LINES)
