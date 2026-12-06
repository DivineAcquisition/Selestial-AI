/** The starting collections and what each one defaults to (docs/knowledge/00-architecture.md, section 2). */
import type { AccessLevel, EntryKind, KnowledgeReader } from "./schema";

export type Starter = {
  key: string;
  name: string;
  description: string;
  access: AccessLevel;
  agents: KnowledgeReader[];
  external: boolean;
  kind: EntryKind;
};

const CUSTOMER_FACING: KnowledgeReader[] = ["chat", "sales", "customer-care", "retention"];

export const STARTERS: readonly Starter[] = [
  { key: "company", name: "Company and brand", description: "Who you are, your story and voice, and what sets you apart.", access: "everyone", agents: ["chat", "sales", "customer-care", "retention", "marketing", "recruiter", "dispatch", "quality"], external: true, kind: "reference" },
  { key: "services", name: "Services and customer expectations", description: "What each service includes, what it doesn't, and what clients can expect.", access: "everyone", agents: [...CUSTOMER_FACING, "dispatch", "quality", "marketing"], external: true, kind: "answer" },
  { key: "standards", name: "Cleaning standards and procedures", description: "How the work is done: methods, products, room-by-room standards and safety.", access: "everyone", agents: ["chat", "dispatch", "quality", "customer-care"], external: false, kind: "procedure" },
  // Answers for applicants: Recruiter may use them in replies, so they are readable by everyone in the company too (words
  // sent outside are never kept from the company's own staff). Restrict an entry, such as internal pay notes, to Owners
  // and Managers and Recruiter stops using it.
  { key: "hiring", name: "Hiring and onboarding", description: "What applicants and new cleaners need to know: the job, training, schedules and expectations.", access: "everyone", agents: ["chat", "recruiter"], external: true, kind: "answer" },
  { key: "communication", name: "Customer communication and FAQs", description: "Answers to common questions and how you like to speak with clients.", access: "everyone", agents: CUSTOMER_FACING, external: true, kind: "answer" },
  { key: "marketing", name: "Marketing guidance", description: "Brand voice, approved claims, positioning and words to avoid.", access: "everyone", agents: ["chat", "marketing", "sales"], external: true, kind: "guidance" },
  { key: "policies", name: "Business policies", description: "Cancellations, payments, guarantees, keys and access, pets, and other rules you run by.", access: "everyone", agents: ["chat", "sales", "customer-care", "retention", "dispatch", "quality"], external: false, kind: "policy" },
];

export const STARTER_BY_KEY = new Map(STARTERS.map((starter) => [starter.key, starter]));

/** Defaults for a collection the owner made: internal, Chat only, until they say otherwise. */
export const CUSTOM_DEFAULTS: Omit<Starter, "key" | "name" | "description"> = { access: "everyone", agents: ["chat"], external: false, kind: "reference" };

export function defaultsFor(starter: string | undefined): Omit<Starter, "key" | "name" | "description"> {
  const found = starter ? STARTER_BY_KEY.get(starter) : undefined;
  return found ? { access: found.access, agents: [...found.agents], external: found.external, kind: found.kind } : { ...CUSTOM_DEFAULTS, agents: [...CUSTOM_DEFAULTS.agents] };
}

export const READER_LABELS: Record<KnowledgeReader, string> = {
  chat: "Company Chat",
  sales: "Sales",
  recruiter: "Recruiter",
  dispatch: "Dispatch",
  retention: "Retention",
  quality: "Quality",
  "customer-care": "Care",
  marketing: "Marketing",
};

export const KIND_LABELS: Record<EntryKind, string> = {
  policy: "Operating policy",
  procedure: "Procedure",
  answer: "Approved answer",
  guidance: "Wording or brand guidance",
  exception: "Client or property exception",
  reference: "Reference",
};

export const ACCESS_LABELS: Record<AccessLevel, string> = {
  everyone: "Everyone in the company",
  managers: "Owners and Managers",
  owner: "Owner only",
};
