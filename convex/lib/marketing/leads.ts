/**
 * Leads downloaded from a Meta instant form (Ads Manager or Meta Business Suite › Leads, "Download CSV"), read as
 * data for Sales: who, how to reach them, when, from which campaign, and their answers to the form's questions.
 * Each becomes one inquiry through Sales' own intake, once per Meta lead id. A file records nothing about
 * permission to text or email: none is assumed. Anything that can't be read is listed, never guessed.
 */
import { csvCells, csvLines } from "./csv";

export type MetaLead = {
  id: string;
  createdAt: number | null;
  name: string;
  email?: string;
  phone?: string;
  postalCode?: string;
  city?: string;
  campaignName?: string;
  campaignId?: string;
  formName?: string;
  answers: { question: string; answer: string }[];
};

export const LEAD_LIMITS = { bytes: 512 * 1024, rows: 500 } as const;

const norm = (header: string) => header.toLowerCase().replace(/^\uFEFF/, "").trim().replace(/[\s-]+/g, "_");

const KNOWN: Record<string, string[]> = {
  id: ["id", "lead_id"],
  created: ["created_time", "created", "date"],
  fullName: ["full_name", "name"],
  firstName: ["first_name"],
  lastName: ["last_name"],
  email: ["email", "email_address", "work_email"],
  phone: ["phone_number", "phone", "mobile_number"],
  postalCode: ["zip_code", "zip", "post_code", "postal_code", "zipcode"],
  city: ["city"],
  campaignName: ["campaign_name"],
  campaignId: ["campaign_id"],
  formName: ["form_name"],
};
/** Meta's own columns that aren't the person's answers. */
const META_COLUMNS = new Set(["ad_id", "ad_name", "adset_id", "adset_name", "form_id", "is_organic", "platform", "lead_status", "inbox_url", "street_address", "state", "country", "retailer_item_id", "vehicle"]);

const clean = (value: string, max: number) => value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

export function parseMetaLeads(text: string): { leads: MetaLead[]; problems: string[]; read: number } {
  if (text.length > LEAD_LIMITS.bytes) return { leads: [], problems: [`The file is larger than ${LEAD_LIMITS.bytes / 1024} KB. Download fewer leads at a time.`], read: 0 };
  const lines = csvLines(text);
  let headerAt = -1;
  let headers: string[] = [];
  for (let i = 0; i < Math.min(lines.length, 5); i += 1) {
    const cells = csvCells(lines[i]).map(norm);
    if (cells.includes("id") && cells.some((c) => KNOWN.email.includes(c) || KNOWN.phone.includes(c) || KNOWN.fullName.includes(c))) {
      headerAt = i;
      headers = cells;
      break;
    }
  }
  if (headerAt < 0) return { leads: [], problems: ["This doesn't look like a Meta leads file: it needs an id column and an email, phone or name column."], read: 0 };
  const at = Object.fromEntries(Object.entries(KNOWN).map(([key, names]) => [key, headers.findIndex((h) => names.includes(h))])) as Record<keyof typeof KNOWN, number>;
  const knownAt = new Set(Object.values(at).filter((i) => i >= 0));
  const questions = headers.map((h, i) => ({ h, i })).filter(({ h, i }) => !knownAt.has(i) && !META_COLUMNS.has(h) && h);
  const problems: string[] = [];
  const leads: MetaLead[] = [];
  const seen = new Set<string>();
  const body = lines.slice(headerAt + 1);
  if (body.length > LEAD_LIMITS.rows) problems.push(`Only the first ${LEAD_LIMITS.rows} leads were read.`);
  for (const [index, line] of body.slice(0, LEAD_LIMITS.rows).entries()) {
    const cells = csvCells(line);
    const get = (i: number, max = 160) => (i >= 0 ? clean(cells[i] ?? "", max) : "");
    const row = index + headerAt + 2;
    const id = get(at.id, 40).replace(/^l:/i, "");
    if (!/^\d{5,25}$/.test(id)) {
      if (problems.length < 20) problems.push(`Row ${row}: no Meta lead id. Skipped.`);
      continue;
    }
    if (seen.has(id)) continue;
    seen.add(id);
    const emailRaw = get(at.email, 200).toLowerCase();
    const email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailRaw) ? emailRaw : undefined;
    const phoneRaw = get(at.phone, 40).replace(/^p:/i, "");
    const digits = phoneRaw.replace(/\D/g, "");
    const phone = digits.length >= 7 && digits.length <= 15 ? phoneRaw : undefined;
    if (!email && !phone) {
      if (problems.length < 20) problems.push(`Row ${row}: no email or phone number that can be read. Skipped.`);
      continue;
    }
    const name = get(at.fullName) || [get(at.firstName, 80), get(at.lastName, 80)].filter(Boolean).join(" ");
    const created = get(at.created, 40);
    const parsed = created ? Date.parse(created) : Number.NaN;
    const answers = questions
      .map(({ h, i }) => ({ question: clean(h.replace(/_/g, " ").replace(/\?$/, ""), 120), answer: get(i, 300) }))
      .filter((a) => a.answer)
      .slice(0, 10);
    leads.push({
      id,
      createdAt: Number.isFinite(parsed) ? parsed : null,
      name,
      ...(email ? { email } : {}),
      ...(phone ? { phone } : {}),
      ...(get(at.postalCode, 12) ? { postalCode: get(at.postalCode, 12) } : {}),
      ...(get(at.city, 80) ? { city: get(at.city, 80) } : {}),
      ...(get(at.campaignName, 120) ? { campaignName: get(at.campaignName, 120) } : {}),
      ...(get(at.campaignId, 30).replace(/\D/g, "") ? { campaignId: get(at.campaignId, 30).replace(/\D/g, "") } : {}),
      ...(get(at.formName, 120) ? { formName: get(at.formName, 120) } : {}),
      answers,
    });
  }
  return { leads, problems, read: leads.length };
}

/** A lead's answers as Meta sends them for one form, read the same way as a row of its downloaded file. */
export function leadFromFields(lead: { id: string; createdAt: number | null; fields: { name: string; values: string[] }[] }): MetaLead {
  const get = (names: string[], max = 160) => clean(lead.fields.find((f) => names.includes(norm(f.name)))?.values[0] ?? "", max);
  const known = new Set(Object.values(KNOWN).flat());
  const emailRaw = get(KNOWN.email, 200).toLowerCase();
  const phoneRaw = get(KNOWN.phone, 40).replace(/^p:/i, "");
  const count = phoneRaw.replace(/\D/g, "").length;
  return {
    id: lead.id,
    createdAt: lead.createdAt,
    name: get(KNOWN.fullName) || [get(KNOWN.firstName, 80), get(KNOWN.lastName, 80)].filter(Boolean).join(" "),
    ...(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailRaw) ? { email: emailRaw } : {}),
    ...(count >= 7 && count <= 15 ? { phone: phoneRaw } : {}),
    ...(get(KNOWN.postalCode, 12) ? { postalCode: get(KNOWN.postalCode, 12) } : {}),
    ...(get(KNOWN.city, 80) ? { city: get(KNOWN.city, 80) } : {}),
    answers: lead.fields.filter((f) => !known.has(norm(f.name)) && !META_COLUMNS.has(norm(f.name))).map((f) => ({ question: clean(f.name.replace(/_/g, " ").replace(/\?$/, ""), 120), answer: clean(f.values.join(", "), 300) })).filter((a) => a.answer).slice(0, 10),
  };
}
/** Meta fills its own test leads with these words. They are never a person. */
export const looksLikeTest = (lead: { fields: { values: string[] }[] }) => lead.fields.some((f) => f.values.some((v) => /^<?test lead: dummy data/i.test(v.trim()) || /^test@(?:fb|meta)\.com$/i.test(v.trim())));
