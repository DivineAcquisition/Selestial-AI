/**
 * Industry templates: starting points written for cleaning companies in general. They are not this company's
 * policy. Each becomes a draft labelled "Starting point, not approved" with the details to fill in, and nothing
 * from a template reaches an agent until a person edits and approves it. Templates that touch guarantees, pay,
 * legal terms or safety say so, and never start approved.
 */
import type { EntryKind } from "./schema";

export type Template = {
  key: string;
  title: string;
  /** The starting collection's key. */
  collection: string;
  kind: EntryKind;
  summary: string;
  body: string;
  /** What the company must fill in before approving it. */
  fillIn: string[];
  /** Why it needs particular care before approval. */
  sensitive?: string;
};

export const TEMPLATES: readonly Template[] = [
  {
    key: "what-standard-includes",
    title: "What a standard clean includes",
    collection: "services",
    kind: "answer",
    summary: "The rooms and tasks a standard clean covers, and what it leaves out.",
    body: "## Included in every room\n- Dust reachable surfaces [FILL IN: height limit]\n- Vacuum and mop floors\n- Empty trash\n\n## Kitchen\n- Wipe counters and the outside of appliances\n- Clean the sink\n\n## Bathrooms\n- Clean toilet, tub or shower, sink and mirrors\n\n## Not included unless added\n- Inside the oven or fridge\n- Inside cabinets\n- Interior windows\n- [FILL IN: anything else you exclude]",
    fillIn: ["Which tasks you include in each room", "What you exclude", "How extras are added and priced (from Services)"],
  },
  {
    key: "first-visit-expectations",
    title: "What to expect on the first visit",
    collection: "services",
    kind: "answer",
    summary: "How the first visit works, so new clients know what to prepare.",
    body: "Your first visit usually takes longer than later visits, because the team is getting to know your home.\n\n- Arrival window: [FILL IN]\n- Please let us know about pets, alarms and parking before the visit.\n- If something is not right, tell us within [FILL IN: hours] and we will arrange to fix it.",
    fillIn: ["Arrival window", "How clients share access and parking details", "How soon a client should report a problem"],
  },
  {
    key: "satisfaction-guarantee",
    title: "Satisfaction guarantee",
    collection: "policies",
    kind: "policy",
    summary: "What happens when a client is not happy with a clean.",
    body: "If you are not satisfied with an area we cleaned, contact us within [FILL IN: hours] of the visit. We will [FILL IN: re-clean the area at no charge / other remedy].\n\nThe guarantee covers: [FILL IN]\nIt does not cover: [FILL IN]",
    fillIn: ["The time limit", "The remedy you offer", "What is and is not covered"],
    sensitive: "A guarantee is a promise to clients. Approve only the remedy you actually offer.",
  },
  {
    key: "cancellation-policy",
    title: "Cancellations and rescheduling",
    collection: "policies",
    kind: "policy",
    summary: "How much notice clients give to change or cancel, and any fee.",
    body: "Please give at least [FILL IN: hours] hours' notice to cancel or move a visit.\n\nChanges with less notice may be charged [FILL IN: fee].\n\nA client's signed agreement may set different terms, and those terms apply to that client.",
    fillIn: ["Notice in hours", "Late change fee, if any"],
    sensitive: "Care's Playbook holds the change notice and fee Care actually applies. If these differ, Selestial will propose updating the Playbook separately.",
  },
  {
    key: "keys-and-access",
    title: "Keys, codes and home access",
    collection: "policies",
    kind: "policy",
    summary: "How the company handles keys and entry for clients who are not home.",
    body: "- How we store keys: [FILL IN]\n- Who on the team may hold a key or code: [FILL IN]\n- What happens if the team cannot get in: [FILL IN]\n\nAccess codes themselves are never written here: they are kept on the property's protected access instructions.",
    fillIn: ["Key storage", "Who may hold keys", "What happens on a lockout"],
  },
  {
    key: "pets",
    title: "Pets in the home",
    collection: "communication",
    kind: "answer",
    summary: "How the team works around pets.",
    body: "We are happy to clean homes with pets. Please let us know [FILL IN: what you need to know: secured pets, pets that must not go outside].\n\n[FILL IN: any pet-related extra charge, from Services]",
    fillIn: ["What clients should tell you about pets", "Any related charge"],
  },
  {
    key: "brand-voice",
    title: "How we sound",
    collection: "marketing",
    kind: "guidance",
    summary: "The words and tone the company uses with clients and in marketing.",
    body: "## Our tone\n[FILL IN: for example warm, direct, professional]\n\n## Words we use\n- [FILL IN]\n\n## Words and claims we avoid\n- [FILL IN]\n\nOnly claims confirmed in Marketing's Playbook are used in marketing.",
    fillIn: ["Tone", "Words you like", "Words and claims to avoid"],
  },
  {
    key: "supplies-and-products",
    title: "Supplies and products we use",
    collection: "standards",
    kind: "procedure",
    summary: "Who brings supplies and which products are used.",
    body: "- We bring: [FILL IN]\n- Clients provide: [FILL IN]\n- Products for sensitive surfaces: [FILL IN]\n- Products we never use: [FILL IN]",
    fillIn: ["What the team brings", "What clients provide", "Special products"],
  },
  {
    key: "safety-basics",
    title: "Safety on the job",
    collection: "standards",
    kind: "procedure",
    summary: "Basic safety rules for cleaners on site.",
    body: "- Never mix cleaning chemicals.\n- [FILL IN: ladder or height rules]\n- [FILL IN: what to do after an injury or damage]\n- Report a hazard to [FILL IN: who] before continuing.",
    fillIn: ["Height and ladder rules", "Who to report to", "Injury and damage steps"],
    sensitive: "Safety procedures must match your training and insurance. Review with whoever is responsible for safety.",
  },
  {
    key: "applicant-faq",
    title: "What applicants ask about the job",
    collection: "hiring",
    kind: "answer",
    summary: "Answers to the questions applicants ask most.",
    body: "- Typical schedule: [FILL IN]\n- Do I need a car? [FILL IN]\n- Are supplies provided? [FILL IN]\n- How does training work? [FILL IN]\n\nPay is stated only from the role's approved pay in Recruiter.",
    fillIn: ["Schedule", "Transport", "Supplies", "Training"],
    sensitive: "Recruiter states pay only from the role's approved details; do not add pay figures here.",
  },
];
