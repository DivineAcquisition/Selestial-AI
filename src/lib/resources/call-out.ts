/** The call-out plan: its steps and its messages. The blanks are filled in the visitor's browser and go nowhere. */
export const BLANKS = {
  cleaner: { label: "Cleaner who’s out", example: "Sam", placeholder: "cleaner’s name" },
  backup: { label: "Backup", example: "Jo", placeholder: "backup’s name" },
  customer: { label: "Customer", example: "Alex", placeholder: "customer’s name" },
  time: { label: "Job time", example: "10am", placeholder: "job time" },
  company: { label: "Your company", example: "Bright Oak Cleaning", placeholder: "your company" },
} as const;
export type Blank = keyof typeof BLANKS;
export const BLANK_IDS = Object.keys(BLANKS) as Blank[];

export type Message = { id: string; to: "cleaner" | "backup" | "customer"; when: string; text: string };
export type Step = { id: string; clock: string; title: string; body: string; messages: Message[] };

export const STEPS: Step[] = [
  {
    id: "facts",
    clock: "First 2 minutes",
    title: "Find out what they have",
    body: "Keys, door codes, supplies. Without those, a backup can’t start. Don’t ask what’s wrong with them.",
    messages: [
      { id: "ack", to: "cleaner", when: "They called out", text: "Thanks for telling me, {cleaner}. I’ve got {time} from here. Do you have a key, a code or any supplies for that job? If so, where can someone pick them up?" },
      { id: "missing", to: "cleaner", when: "They didn’t show and haven’t called", text: "Hi {cleaner}, you were due at {time} and I haven’t heard from you. Are you OK? Please call or text me as soon as you see this." },
    ],
  },
  {
    id: "today",
    clock: "Next 5 minutes",
    title: "Look at today before you call anyone",
    body: "Is anyone finishing early nearby? Could a two-person job lend you one? Can this job start two hours later? Moving a cleaner you already have beats finding a new one.",
    messages: [],
  },
  {
    id: "ask",
    clock: "10 minutes each",
    title: "Ask one backup at a time",
    body: "Say the time, the area, how long and the pay, so they can answer in one word. No answer by the deadline means the next person.",
    messages: [{ id: "offer", to: "backup", when: "To each backup, in turn", text: "Hi {backup}, can you take a clean today at {time}? It’s in [area], about [hours] hours, [pay]. Please reply YES or NO in the next 10 minutes. After that I’ll ask someone else." }],
  },
  {
    id: "customer",
    clock: "An hour before the job",
    title: "Tell the customer, covered or not",
    body: "Covered: say who’s coming. Late: give a real time. Can’t cover: say so and offer two times you can actually staff.",
    messages: [
      { id: "covered", to: "customer", when: "Someone else is coming", text: "Hi {customer}, it’s {company}. Your clean is still on for {time}. {backup} is coming today instead of {cleaner}, and has your notes." },
      { id: "late", to: "customer", when: "You’ll be late", text: "Hi {customer}, it’s {company}. We’re running behind today and will be with you by [new time] instead of {time}. If that doesn’t work, reply and we’ll find another time." },
      { id: "move", to: "customer", when: "You have to move it", text: "Hi {customer}, it’s {company}. I’m sorry, we can’t make {time} today. I can do [day and time] or [day and time]. Which is better for you? If neither works, tell me what does." },
    ],
  },
  {
    id: "handover",
    clock: "Before the backup leaves",
    title: "Hand over the job, not just the address",
    body: "How to get in, what the customer cares about, pets, parking, and the checklist. Then change the schedule, so nobody else drives there too.",
    messages: [{ id: "handover", to: "backup", when: "They said yes", text: "Thank you, {backup}. It’s [address] at {time}. Way in: [key or code]. The customer is {customer}. Please look out for: [notes]. Text me when you’re in and when you’re done." }],
  },
  {
    id: "after",
    clock: "That evening",
    title: "Make the next one easier",
    body: "Thank whoever covered. Pay everyone for what they worked. Write down who said yes and who didn’t answer. If you moved a customer, check the new time is really booked.",
    messages: [],
  },
];

export const MESSAGES: Message[] = STEPS.flatMap((step) => step.messages);

export type Blanks = Record<Blank, string>;
export const NO_BLANKS: Blanks = { cleaner: "", backup: "", customer: "", time: "", company: "" };

/** A message with the names filled in. What hasn't been typed stays a [blank], so nothing is sent half-finished by accident. */
export function filled(text: string, blanks: Blanks): string {
  return text.replace(/\{(\w+)\}/g, (_, key: string) => blanks[key as Blank]?.trim() || `[${BLANKS[key as Blank].placeholder}]`);
}

/** How long there is, and what to do with it. A real table on the page. */
export const TIME_LEFT: { left: string; first: string; customer: string }[] = [
  { left: "The night before", first: "Ask backups tonight, then again first thing.", customer: "Only if you can’t cover it by 8am." },
  { left: "More than 2 hours", first: "Move someone you already have, then ask backups.", customer: "An hour before the job, covered or not." },
  { left: "Less than 2 hours", first: "Ask for a later start and ask backups at the same time.", customer: "Now. Give a real time, or two new ones." },
  { left: "The job has started", first: "Call the cleaner once, text once, then treat it as a call-out.", customer: "Now. Don’t wait for the cleaner to answer." },
];

export function planText(blanks: Blanks): string {
  return ["When a cleaner calls out", "", ...STEPS.flatMap((step, index) => [`${index + 1}. ${step.title} (${step.clock.charAt(0).toLowerCase()}${step.clock.slice(1)})`, step.body, ...step.messages.map((message) => `   ${message.when}: “${filled(message.text, blanks)}”`), ""])].join("\n").trim();
}
