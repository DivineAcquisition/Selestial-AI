/**
 * Reviewed CSV imports of Selestial's own contacts (docs/growth/00-architecture.md, "Imports"). Pure.
 *
 * Mapping is chosen by a person (suggested from the headers); every row is validated and matched against existing
 * records before anything is written; the preview shows what will happen. An imported contact is never opted in:
 * consent stays "unknown" unless the file says it was granted AND the person importing states where that consent
 * came from, and even then it is recorded as a claim (source "import_claim") with that note, not as a form opt-in.
 *
 * Duplicates are matched only on an exact email or an exact normalized phone. Never on a company name, a shared
 * household phone alone with a different email, or a website domain.
 */
import { normalEmail, normalPhone } from "./policy";

export const IMPORT_FIELDS = ["name", "email", "phone", "company", "website", "role", "timeZone", "currentSoftware", "teamSize", "services", "bottleneck", "tags", "notes", "smsConsent", "emailConsent"] as const;
export type ImportField = (typeof IMPORT_FIELDS)[number];
export const IMPORT_FIELD_WORDS: Record<ImportField, string> = {
  name: "Name",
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
};

const GUESS: { field: ImportField; match: RegExp }[] = [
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
  { field: "smsConsent", match: /sms.?(consent|opt)|text.?(consent|opt)/i },
  { field: "emailConsent", match: /email.?(consent|opt)|newsletter/i },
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
  return out;
}

const YES = /^(y|yes|true|1|granted|opted in|opt-in)$/i;

export type Validated = { issues: string[]; email: string | null; phone: string | null; smsClaimed: boolean; emailClaimed: boolean; teamSize: number | null };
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
    const n = Number(values.teamSize.replace(/[^\d.]/g, ""));
    if (Number.isFinite(n) && n >= 0 && n < 10_000) teamSize = Math.round(n);
    else issues.push("Team size isn't a number");
  }
  if (values.timeZone) {
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: values.timeZone });
    } catch {
      issues.push("Time zone isn't recognised");
    }
  }
  return { issues, email, phone, smsClaimed: YES.test(values.smsConsent ?? ""), emailClaimed: YES.test(values.emailConsent ?? ""), teamSize };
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
