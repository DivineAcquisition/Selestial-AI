/**
 * The cleaner interview: what to ask, what a good answer sounds like, and what to leave out. The questions to ask pass the
 * product's own fair-hiring check (convex/lib/recruiter/fairness.ts), and a test keeps it that way. Scores live in the
 * visitor's browser and go nowhere.
 */
export type Question = { id: string; topic: string; ask: string; good: string; listen: string };

export const QUESTIONS: Question[] = [
  { id: "getting-there", topic: "Getting there", ask: "This job starts at 8, across town. How would you get there?", good: "A plan, and what they’d do if it fell through.", listen: "They haven’t thought about it." },
  { id: "reliable", topic: "Turning up", ask: "Think of a shift you couldn’t make. What did you do about it?", good: "They told someone early and helped sort it out.", listen: "Nobody knew until the customer called. Ask what they did, never why they were off." },
  { id: "bathroom", topic: "Skill", ask: "Talk me through cleaning a bathroom, start to finish.", good: "Top to bottom, a separate cloth for the toilet, and time for the product to work.", listen: "Toilet first, then the same cloth everywhere." },
  { id: "products", topic: "Safety", ask: "Which products would you never mix? How do you check one is safe on a surface?", good: "Never bleach with anything else. They read the label and test a hidden spot.", listen: "They mix their own “stronger” cleaner." },
  { id: "breakage", topic: "Honesty", ask: "You break a vase and nobody’s home. What do you do?", good: "Stop, take a photo, and tell you before the customer finds it.", listen: "They’d leave a note, or say nothing." },
  { id: "complaint", topic: "Customers", ask: "A customer says you missed the shower. You’re sure you didn’t. What do you say?", good: "They stay polite, offer to do it again, and let you know.", listen: "They argue, or blame someone else on the team." },
  { id: "behind", topic: "Pace", ask: "It’s a three-hour job. Two hours in, you’re half done. What now?", good: "They call you before the time’s up, and finish the rooms that matter most.", listen: "They rush the rest, or stay late without telling you." },
  { id: "side-work", topic: "Trust", ask: "A customer offers you cash to come back on your own. What do you tell them?", good: "They pass it to you.", listen: "They don’t see a problem." },
];

export const SCORES = [
  { value: 0, label: "Not yet" },
  { value: 1, label: "Some of it" },
  { value: 2, label: "Strong" },
] as const;
export type Score = (typeof SCORES)[number]["value"];

/** Questions to leave out, and the one about the job that gets you what you need to know. */
export const LEAVE_OUT: { about: string; not: string; instead: string }[] = [
  { about: "Health or disability", not: "Do you have a bad back?", instead: "This job means carrying a vacuum upstairs. How would you do that?" },
  { about: "Children or plans for them", not: "Who looks after your kids?", instead: "This job is Tuesdays, 8 to 4. Can you work that?" },
  { about: "Where they’re from", not: "Where are you from originally?", instead: "Which parts of town can you get to?" },
  { about: "Religion", not: "Do you go to church on Sundays?", instead: "We clean every other Sunday. Can you work those?" },
  { about: "Age", not: "How old are you?", instead: "How long have you cleaned for a living?" },
];

export function interviewText(): string {
  return ["Cleaner interview", "Ask everyone the same questions, in the same order. Score 0, 1 or 2.", "", ...QUESTIONS.flatMap((question, index) => [`${index + 1}. ${question.ask}   Score: ___`, `   Good: ${question.good}`, `   Listen for: ${question.listen}`, ""])].join("\n").trim();
}
