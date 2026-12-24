"""The Recruiter film's voiceover.  python voice.py <models dir> [lines…]   (see ../speech.py)"""
import os, sys; sys.path.append(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
LINES = {
    "a1": "You need more cleaners.", "a2": "What you got was a second job.",
    "b1": "Meet Recruiter.", "b2": "An AI hiring agent, built for cleaning companies.",
    "c1": "Share one link.", "c2": "Applicants fill it in on their phone, and every one lands in one place.",
    "d1": "Recruiter checks each answer against what you need.", "d2": "Experience. Saturdays. Supplies. And it shows you why.", "d3": "So you know who's worth a call.",
    "e1": "You tap invite. They pick a time.", "e2": "It's booked. No phone tag.",
    "f1": "When you find the one, approve the offer.", "f2": "She accepts on her phone.",
    "g1": "Then onboarding. Every step tracked, until she's ready for her first job.", "g2": "And you give the final okay.",
    "h1": "Every applicant tracked.", "h2": "Every interview booked.", "h3": "Every new hire, ready.", "h4": "You grow the team. Recruiter does the chasing.",
    "i1": "And Recruiter's just your first hire.", "i2": "Sales. Dispatch. Quality. Care. A whole office team, when you're ready.",
    "j1": "Start with Recruiter, for forty-nine dollars a month.", "j2": "Get yours, at celestial dot i o, slash recruiter.",
}
if __name__ == "__main__": from speech import speak; speak(LINES)
