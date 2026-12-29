/**
 * Reviewed CSV imports of Selestial's own contacts (docs/growth/00-architecture.md, "Imports"). Pure.
 *
 * Mapping is chosen by a person (suggested from the headers); every row is validated and matched against existing
 * records before anything is written; the preview shows what will happen. An imported contact is never opted in:
 * consent stays "unknown" unless the file says it was granted AND the person importing states where that consent
 * came from, and even then it is recorded as a claim (source "import_claim") with that note, not as a form opt-in.
 * A no is taken at its word: whoever the file says opted out is opted out here, so a list can't lose an unsubscribe.
 *
 * Duplicates are matched only on an exact email or an exact normalized phone. Never on a company name, a shared
 * household phone alone with a different email, or a website domain.
 */
import { aboutNumber } from "../aboutNumber";
import { isOptOut } from "../migration/rules";
import { normalEmail, normalPhone } from "./policy";

export const IMPORT_FIELDS = ["name", "lastName", "email", "phone", "company", "website", "role", "timeZone", "currentSoftware", "teamSize", "services", "bottleneck", "tags", "notes", "smsConsent", "emailConsent", "optedOut"] as const;
export type ImportField = (typeof IMPORT_FIELDS)[number];
export const IMPORT_FIELD_WORDS: Record<ImportField, string> = {
  name: "Name",
  lastName: "Last name",
  email: "Email",
  phone: "Phone",
  company: "Company",
  website: "Website",
  role: "Role",
  timeZone: "Time zone",
  currentSoftware: "Current software",
  teamSize: "Team size",
  services: "Services",
  bottleneck: "Primary bottleneck",
  tags: "Tags",
  notes: "Note",
  smsConsent: "Text consent (yes/no)",
  emailConsent: "Email consent (yes/no)",
  optedOut: "Opted out (yes/no)",
};

const GUESS: { field: ImportField; match: RegExp }[] = [
  // Before "email" and "name", which their headers also contain. "Email opt-out: yes" is the opposite of consent.
  { field: "optedOut", match: /unsub|opt(ed)?.?out|do.?not.?(contact|e-?mail|text|call)|\bdnc\b/i },
  { field: "smsConsent", match: /sms.?(consent|opt)|text.?(consent|opt)/i },
  { field: "emailConsent", match: /e-?mail.?(consent|opt)|newsletter/i },
  { field: "lastName", match: /last.?name|surname|family.?name/i },
  { field: "email", match: /e-?mail/i },
  { field: "phone", match: /phone|mobile|cell|tel/i },
  { field: "company", match: /company|business|organi[sz]ation|account/i },
  { field: "website", match: /website|url|domain|site/i },
  { field: "name", match: /^(full )?name$|contact name|first.?name|owner/i },
  { field: "role", match: /role|title|position/i },
  { field: "timeZone", match: /time ?zone|tz/i },
  { field: "currentSoftware", match: /software|platform|crm|system/i },
  { field: "teamSize", match: /team|cleaners|staff size|employees|headcount/i },
  { field: "services", match: /services?/i },
  { field: "bottleneck", match: /bottleneck|pain|problem|challenge/i },
  { field: "tags", match: /tags?|labels?/i },
  { field: "notes", match: /notes?|comment/i },
];

/** A suggested mapping: header → field. Each field is used once; unmatched headers are left out. */
export function suggestMapping(headers: readonly string[]): Record<string, ImportField> {
  const out: Record<string, ImportField> = {};
  const used = new Set<ImportField>();
  for (const header of headers) {
    const hit = GUESS.find((g) => !used.has(g.field) && g.match.test(header.trim()));
    if (hit) {
      out[header] = hit.field;
      used.add(hit.field);
    }
  }
  return out;
}

export type Mapped = Partial<Record<ImportField, string>>;
export function mapRow(headers: readonly string[], row: readonly string[], mapping: Record<string, string>): Mapped {
  const out: Mapped = {};
  headers.forEach((header, i) => {
    const field = mapping[header] as ImportField | undefined;
    const value = row[i]?.trim();
    if (field && (IMPORT_FIELDS as readonly string[]).includes(field) && value) out[field] = value.slice(0, 500);
  });
  // A file with the name in two columns: one name here.
  if (out.lastName) {
    out.name = [out.name, out.lastName].filter(Boolean).join(" ").slice(0, 500);
    delete out.lastName;
  }
  return out;
}

const YES = /^(y|yes|true|1|granted|opted in|opt-in)$/i;
/** Asked to be left alone, in the words lists use for it. It counts whatever the record here says. */
const OPTED_OUT = /\b(unsub\w*|opt(ed)?[ -]?out|revoked|withdrawn|stop(ped)?|dnc|do not (contact|text|call|e-?mail)|don['\u2019]t (contact|text|call|e-?mail))\b/i;
/** Never said yes. It holds for a new contact; it doesn't undo a yes given to Selestial. */
const NO = /^(n|no|false|0|none|denied|declined|refused)$/i;
export type Refusal = "opted_out" | "no" | null;
const refusalIn = (value: string | undefined): Refusal => (!value ? null : OPTED_OUT.test(value) ? "opted_out" : NO.test(value.trim()) ? "no" : null);

export type Validated = { issues: string[]; email: string | null; phone: string | null; smsClaimed: boolean; emailClaimed: boolean; smsRefused: Refusal; emailRefused: Refusal; teamSize: number | null };
export function validateRow(values: Mapped): Validated {
  const issues: string[] = [];
  const email = values.email ? normalEmail(values.email) : null;
  const phone = values.phone ? normalPhone(values.phone) : null;
  if (values.email && !email) issues.push("Email isn't a valid address");
  if (values.phone && !phone) issues.push("Phone isn't a valid number");
  if (!email && !phone) issues.push("Needs an email or a phone");
  if (!values.name && !values.company) issues.push("Needs a name or a company");
  let teamSize: number | null = null;
  if (values.teamSize) {
    const n = aboutNumber(values.teamSize);
    if (n !== null && n < 10_000) teamSize = n;
    else issues.push("Team size isn't a number");
  }
  if (values.timeZone) {
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: values.timeZone });
    } catch {
      issues.push("Time zone isn't recognised");
    }
  }
  const left = isOptOut(values.optedOut);
  return { issues, email, phone, smsClaimed: !left && YES.test(values.smsConsent ?? ""), emailClaimed: !left && YES.test(values.emailConsent ?? ""), smsRefused: left ? "opted_out" : refusalIn(values.smsConsent), emailRefused: left ? "opted_out" : refusalIn(values.emailConsent), teamSize };
}

/** Duplicate candidates for a person, by exact identity only. Company names and domains never decide. */
export type Candidate = { id: string; email: string | null; phoneKey: string | null; company: string | null };
export function matchReasons(person: { email: string | null; phone: string | null }, candidate: Candidate): string[] {
  const reasons: string[] = [];
  if (person.email && candidate.email && person.email === candidate.email) reasons.push("Same email");
  if (person.phone && candidate.phoneKey && person.phone === candidate.phoneKey) {
    // A shared phone with two different emails is a household or office line: shown, never a match by itself.
    if (!(person.email && candidate.email && person.email !== candidate.email)) reasons.push("Same phone");
  }
  return reasons;
}
