/**
 * The owner's texting playbook, as review cases (docs/agents/message-voice.md). Its model replies must pass the rules
 * agents are held to, and its robotic ones must not, so a rule can't drift away from what it was written to protect.
 * People and companies here are invented. Nothing here is given to an agent, and nothing is trained on it.
 */
import { describe, expect, it } from "vitest";

import { styleProblem, voiceProblem, type VoiceRules } from "./smsVoice";

type Case = { says: string; thread?: VoiceRules["thread"]; asked?: boolean };
const problem = ({ says, thread, asked }: Case) => voiceProblem(says, { names: ["Alpha Cleaning"], assistant: "Jess", thread, askedIfAutomated: asked }) ?? styleProblem(says, "sms");

const FLOWS: Record<string, Case[]> = {
  "a new quote, to booking": [
    { says: "Hey! This is Jess, Alpha Cleaning's assistant. Happy to help. Is it a regular clean, deep clean, or move-out?", thread: "first" },
    { says: "Nice, congrats on the new place! How many bedrooms and bathrooms?", thread: "active" },
    { says: "Thanks. For a 3 bed 2 bath deep clean it's $285.00. I've got Tuesday or Thursday morning open next week. Either work?", thread: "active" },
    { says: "Perfect, you're booked for Thursday, arriving 9 to 10am. What's the address?", thread: "active" },
  ],
  "a quote follow-up": [
    { says: "Hey Priya, quick one on your deep clean quote. One thing people usually ask: we bring all supplies. Want me to hold Friday morning?" },
    { says: "No worries! Want me to check next Tuesday or Wednesday?", thread: "active" },
  ],
  "the evening before a regular visit": [
    { says: "Hey Dana, it's Jess with Alpha Cleaning. Still good for tomorrow, 9 to 10am? Same lockbox plan as last time?" },
    { says: "Got it, I'll make sure Maria has the updated one. See you tomorrow!", thread: "active" },
  ],
  "moving a visit": [
    { says: "No problem, thanks for letting me know. Want to move it to later this week? I've got Thursday afternoon or Saturday morning.", thread: "active" },
    { says: "Done, Thursday afternoon, arriving 1 to 2. See you then!", thread: "active" },
    { says: "Done, this week is Friday at 10. Your usual Tuesday stays the same after that.", thread: "active" },
  ],
  "nobody home": [
    { says: "Hi Dana, Maria's at the door but nobody's answering. Are you home?" },
    { says: "Hey Dana, we couldn't get in today. Hope everything's ok. Want to rebook for later this week?", thread: "active" },
  ],
  "asked whether it's a bot": [{ says: "Yep, I'm Alpha Cleaning's automated assistant. I can book, move appointments, or answer most questions. Want me to have someone from the team text you instead?", thread: "active", asked: true }],
  "an office's site contact": [{ says: "Thanks. Will someone be there to let the crew in, or is there an after-hours access process?", thread: "active" }],
  "the last quote follow-up": [
    { says: "Hey Mark, it's Jess with Alpha Cleaning. Did you end up going with someone else, or is it just not a good time? Either way is totally fine." },
    { says: "No worries if the timing isn't right. I'll keep your quote on file, so just text me whenever you're ready." },
  ],
  "a late cancellation": [{ says: "No problem, thanks for letting me know. We held that slot for you, so the office checks late changes. Life happens though, want me to move you to later this week?", thread: "active" }],
  "a payment reminder": [
    { says: "Hi Dana, it's Jess with Alpha Cleaning. Quick note that payment for Tuesday's clean hasn't come through yet. I can resend the payment link if that helps." },
    { says: "No worries at all, thank you Dana!", thread: "active" },
  ],
};

const ROBOTIC = [
  "Thank you for contacting us. A representative will reach out shortly.",
  "Please provide the following information:\n1) Square footage\n2) Bedrooms\n3) Bathrooms",
  "Just checking in regarding your quote. Please let me know if you have any questions.",
  "This is our final attempt to reach you. Your quote will expire.",
  "REMINDER: Appointment tomorrow at 09:00. Reply C to confirm.",
  "Your appointment has been successfully scheduled.",
  "Certainly! I'd be happy to assist you with that.",
  "Hi [Name], your cleaning is tomorrow.",
  "Hi Dana, this is Jess, a real person at Alpha Cleaning.",
];

describe("the texting playbook's conversations", () => {
  it.each(Object.entries(FLOWS))("%s: the model replies pass", (_, cases) => {
    for (const one of cases) expect(problem(one), one.says).toBeNull();
  });

  it.each(ROBOTIC)("refuses: %s", (says) => {
    expect(problem({ says })).not.toBeNull();
  });
});
