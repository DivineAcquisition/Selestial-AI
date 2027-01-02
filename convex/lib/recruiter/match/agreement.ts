/**
 * The Owner's signature, given ahead (docs/recruiter/15-screening-and-hiring-path.md, "Working agreements").
 *
 * For one role, the Owner reads the exact working agreement, types their name once and lets Recruiter do the three things
 * they would otherwise do for each person: prepare the copy, send it, and add their signature after the worker signs.
 *
 * What is approved is the words. Only the person's name and start date are filled in for each hire; anything else that
 * would change them (the role, its pay, the text, the Owner) stops it, and the office is asked as before. Every record
 * says it was done under this approval and names it. Nothing here pretends the Owner clicked, and the worker's own
 * signature is only ever theirs: the company's is added after it, never before and never instead.
 */
import { internal } from "../../../_generated/api";
import type { Doc, Id } from "../../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../../_generated/server";
import { DOC_TYPE_BY_KEY, type DocType } from "../../agreements/catalog";
import { contentHash, defOf, kitFor, missingRequired, relevantVariables, render, validate, type Kit } from "../../agreements/compose";
import { sha256 } from "../../agreements/hash";
import { coerce } from "../../agreements/intake";
import { reviewNotes, type Note } from "../../agreements/legal";
import { HOSTED, signingStatus } from "../../agreements/signing";
import { applyEvent, openRequest, startRequest } from "../../agreements/signingStore";
import { createAgreement, type Ctx as StoreCtx } from "../../agreements/store";
import { kitFromTemplate } from "../../agreements/templates";
import { isAnswered, type Terms, type VarDef } from "../../agreements/variables";
import { authorityFor } from "../../authority";
import { localParts } from "../../availability";
import { agreementTypeFor, companyOnboarding } from "../../cleaners/records";
import { readProfile } from "../../compliance/profile";
import { reportAction } from "../../controls/report";
import { recordEvent } from "../../events";
import { isEmailAddress } from "../../agreements/validators";
import { rank } from "../../permissionCatalog";
import { canonical } from "../../services/store";
import { STATE_CODES } from "../../usStates";
import { RECRUITER } from "../applications";
import type { PolicyProblem } from "./policy";
import { matchingAvailable } from "./store";

type Ctx = QueryCtx | MutationCtx;
export type Standing = Doc<"standingAgreements">;

/** Prepare, send and countersign, as Agent Controls shows it. Off until an Owner approves an agreement for a role. */
export const SIGN_AHEAD = "recruiter.send_standing_agreement";
export const standingAvailable = () => matchingAvailable() && process.env.RECRUITER_AUTO_HIRING === "on";

/** What the Owner agrees to when they type their name. Kept with every signature made under it. */
export const SIGN_AHEAD_CONSENT =
  "I have read this agreement and I approve its exact words. For each person who accepts this role's offer, fill in only their name and start date, send it to them, and once they have signed it, add my typed name below as my electronic signature for the company. I can stop this at any time. I agree to sign electronically.";

/** Filled in for each person. Everything else is what the Owner read. */
const PER_PERSON: Record<string, string> = { workerName: "their full name", counterpartySigner: "their full name", engagementStart: "the day they accept" };
/** Said by the company's own records, the role or the signature: never typed on this page. */
const FROM_RECORDS = new Set(["companyName", "companySigner"]);

/** The role's own words and pay, as the agreement states them. */
export function roleAgreementTerms(need: Pick<Doc<"hiringNeeds">, "title" | "location" | "responsibilities" | "compensation" | "engagement">): Terms {
  const terms: Terms = {};
  if (need.title) terms.roleTitle = need.title;
  if (need.location) terms.workLocation = need.location;
  // The clause ends the sentence itself.
  if (need.responsibilities) terms.responsibilities = need.responsibilities.trim().replace(/\.$/, "");
  const pay = need.compensation?.pay;
  if (pay?.kind === "share" && need.engagement === "contractor") {
    terms.payBasis = "share of job price";
    terms.payRateText = `${(pay.shareBps / 100).toFixed(pay.shareBps % 100 ? 2 : 0)}% of the job price`;
  } else if (pay?.kind === "hourly" && need.engagement === "employee") {
    terms.payBasis = "hourly";
    terms.payRateText = `$${(pay.hourlyCents / 100).toFixed(2)} an hour`;
  }
  return terms;
}

export async function standingFor(ctx: Ctx, need: Pick<Doc<"hiringNeeds">, "_id" | "companyId">): Promise<Standing | null> {
  const latest = await ctx.db.query("standingAgreements").withIndex("by_company_need_version", (q) => q.eq("companyId", need.companyId).eq("needId", need._id)).order("desc").first();
  return latest?.status === "active" ? latest : null;
}

/** The kind of agreement this company's onboarding has a new worker of this engagement sign, and null when it asks for none we can prepare. */
async function typeFor(ctx: Ctx, company: Doc<"companies">, engagement: Doc<"hiringNeeds">["engagement"]): Promise<DocType | null> {
  const wanted = agreementTypeFor({ kind: "agreement" }, engagement, await companyOnboarding(ctx, company._id));
  const key = !wanted || wanted === "*" ? (engagement === "employee" ? "employee_offer" : "contractor_agreement") : wanted;
  return DOC_TYPE_BY_KEY.get(key) ?? null;
}

// ── What the Owner reads ─────────────────────────────────────────────────────────────────────────

export type Field = Pick<VarDef, "key" | "label" | "type" | "ask" | "help"> & { choices: string[] | null; value: Terms[string] | null };
export type Proposal = {
  type: DocType | null;
  title: string;
  /** Only the Owner's to answer: what neither the role nor the company's records say. */
  fields: Field[];
  markdown: string;
  problems: string[];
  /** Worth a second look, and not a reason to stop. */
  warnings: string[];
  notes: Note[];
  text: { kind: "company"; title: string; version: number; reviewedBy: string | null } | { kind: "selestial" };
  binding: Binding | null;
  hash: string | null;
};
type Binding = Pick<Standing, "docType" | "title" | "kit" | "terms" | "roleTerms" | "sourceTemplate" | "textHash" | "pay" | "engagement"> & { signer: Standing["signer"] };

const words = (label: string) => new RegExp(`\\[\\[TO CONFIRM:\\s*${label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\]\\]`, "g");

/** The document with each person's own details shown as what they will be. */
function sample(type: DocType, terms: Terms, kit: Kit, title: string): { markdown: string; unresolved: string[] } {
  const known = { ...terms };
  for (const key of Object.keys(PER_PERSON)) delete known[key];
  let { markdown } = render(type, known, { kit, titleOverride: title });
  for (const [key, shown] of Object.entries(PER_PERSON)) {
    const def = defOf(kit, key);
    if (def) markdown = markdown.replace(words(def.label), `[${shown}]`);
  }
  return { markdown, unresolved: [...markdown.matchAll(/\[\[TO CONFIRM:\s*([^\]]+?)\s*\]\]/g)].map((match) => match[1]) };
}

/** The exact agreement this Owner would sign ahead for this role, with what is still missing. Changes nothing. */
export async function proposeStanding(ctx: Ctx, company: Doc<"companies">, owner: Doc<"members">, need: Doc<"hiringNeeds">, answers: Terms): Promise<Proposal> {
  const problems: string[] = [];
  const type = await typeFor(ctx, company, need.engagement);
  const none: Proposal = { type, title: "", fields: [], markdown: "", problems, warnings: [], notes: [], text: { kind: "selestial" }, binding: null, hash: null };
  if (!type) return { ...none, problems: ["Your onboarding names a kind of agreement Selestial doesn't have. Choose one in Onboarding & Readiness."] };
  const signing = signingStatus();
  if (!signing.configured) problems.push(signing.why);
  else if (signing.provider !== HOSTED) problems.push("Agreements here are signed through another service, which Recruiter can't add your signature to.");
  if (!need.compensation) problems.push("This role has no approved pay, so the agreement can't say what it pays.");

  const asOwner = { ...ctx, company, member: owner, role: "owner" as const } as StoreCtx;
  const templates = await ctx.db.query("agreementTemplates").withIndex("by_company_doctype", (q) => q.eq("companyId", company._id).eq("docType", type.key)).take(50);
  const template = templates.find((row) => row.status === "approved" && row.defaultFor.length > 0) ?? templates.find((row) => row.status === "approved");
  const built = template ? await kitFromTemplate(asOwner, template) : null;
  const kit = built?.kit ?? kitFor(type);
  const title = `${type.key === "employee_offer" ? "Employee Offer Letter" : type.label}: ${need.title}`.slice(0, 160);

  const profile = await readProfile(ctx, company._id);
  const roleTerms = roleAgreementTerms(need);
  const fixed: Terms = { ...roleTerms, companyName: profile.identity.legalName?.trim() || company.name, companySigner: `${owner.name}, Owner` };
  const given: Terms = {};
  for (const [key, raw] of Object.entries({ ...(template?.standing ?? {}), ...answers })) {
    const def = defOf(kit, key);
    if (!def || !isAnswered(raw) || key in fixed || key in PER_PERSON || FROM_RECORDS.has(key)) continue;
    const typed = coerce(def, raw);
    if (typed.ok) given[key] = typed.value;
    else problems.push(typed.why);
  }
  // Only what this document asks. An answer to a question it no longer has is left out, never carried along.
  const asked = relevantVariables(type, { ...given, ...fixed }, kit);
  const terms: Terms = { ...Object.fromEntries(Object.entries(given).filter(([key]) => asked.includes(key))), ...Object.fromEntries(Object.entries(fixed).filter(([key]) => asked.includes(key))) };
  const fields = asked
    .filter((key) => !(key in fixed) && !(key in PER_PERSON) && !FROM_RECORDS.has(key))
    .flatMap((key): Field[] => {
      const def = defOf(kit, key);
      return def ? [{ key, label: def.label, type: def.type, ask: def.ask, help: def.help, choices: key === "governingState" ? [...STATE_CODES] : def.choices ? [...def.choices] : null, value: terms[key] ?? null }] : [];
    });
  const missing = missingRequired(type, terms, kit).filter((key) => !(key in PER_PERSON));
  if (missing.length) problems.push(`Still needed: ${missing.map((key) => defOf(kit, key)?.label ?? key).join(", ")}.`);
  const check = validate(type, terms, kit);
  problems.push(...check.errors.map((issue) => issue.message));
  const { markdown, unresolved } = sample(type, terms, kit, title);
  const open = unresolved.filter((label) => !missing.some((key) => defOf(kit, key)?.label === label));
  if (open.length) problems.push(`The text still has something to confirm: ${[...new Set(open)].join(", ")}. Settle it in the template.`);
  const state = typeof terms.governingState === "string" ? terms.governingState : undefined;
  if (template?.jurisdictions?.length && state && !template.jurisdictions.includes(state)) problems.push(`“${template.title}” is approved for ${template.jurisdictions.join(", ")}, not ${state}.`);
  if (!isEmailAddress(owner.email)) problems.push("Your account has no email address to sign with.");

  const flags = kit.clauses.flatMap((clause) => clause.flags ?? []);
  const text: Proposal["text"] = template && built ? { kind: "company", title: template.title, version: built.version, reviewedBy: template.review?.version === built.version ? template.review.reviewer : null } : { kind: "selestial" };
  const shared = { type, title, fields, markdown, problems, warnings: check.warnings.map((issue) => issue.message), notes: reviewNotes(flags, state, terms), text };
  if (problems.length || !need.compensation) return { ...shared, binding: null, hash: null };
  const binding: Binding = {
    docType: type.key, title, terms, roleTerms, engagement: need.engagement, pay: need.compensation.pay,
    kit: { clauses: kit.clauses.map((clause) => ({ ...clause, flags: clause.flags ? [...clause.flags] : undefined })), ...(kit.extra ? { extra: kit.extra.map((def) => ({ key: def.key, label: def.label, type: def.type, group: def.group, ask: def.ask, ...(def.choices ? { choices: [...def.choices] } : {}) })) } : {}) },
    sourceTemplate: template && built ? { kind: "company", key: type.key, templateId: template._id, version: built.version } : { kind: "catalog", key: type.key },
    textHash: contentHash(markdown),
    signer: { memberId: owner._id, name: owner.name, email: owner.email.trim().toLowerCase() },
  };
  return { ...shared, binding, hash: sha256(canonical({ needId: need._id, binding, consent: SIGN_AHEAD_CONSENT, replaces: (await standingFor(ctx, need))?.version ?? 0 })) };
}

// ── Whether it still holds ───────────────────────────────────────────────────────────────────────

/** Why Recruiter can't act on this approval now, or null. `sign` is asked again in the change that adds the signature. Anything unclear is a no. */
export async function standingProblem(ctx: Ctx, company: Doc<"companies">, need: Doc<"hiringNeeds">, row: Standing, step: "prepare" | "sign", now: number): Promise<PolicyProblem | null> {
  const stop = (code: string, text: string): PolicyProblem => ({ code, kind: "stopped", words: text });
  const stale = (code: string, text: string): PolicyProblem => ({ code, kind: "stale", words: text });
  if (row.companyId !== company._id || row.needId !== need._id) return stop("other_role", "This approval is for another role.");
  if (row.status !== "active") return stop("ended", "The approval for this role's agreement was ended or replaced.");
  if (!standingAvailable()) return stop("unavailable", "Signing ahead isn't available on Selestial now.");
  if (company.suspendedAt !== undefined || company.closingAt !== undefined) return stop("company_closed", "This company's account isn't active.");
  const owner = await ctx.db.get(row.signer.memberId);
  if (!owner || owner.companyId !== company._id || owner.status !== "active" || owner.role !== "owner") return stale("signer", "The Owner who signed ahead is no longer an Owner here.");
  if (owner.email.trim().toLowerCase() !== row.signer.email || owner.name !== row.signer.name) return stale("signer", "The Owner's name or email changed since they signed ahead.");
  const authority = await authorityFor(ctx, company._id, SIGN_AHEAD, now);
  if (authority.kind === "paused") return stop("agent_paused", authority.by === "stop" ? "All agents are stopped." : "Recruiter is paused.");
  if (authority.kind !== "level") return stop("not_entitled", authority.kind === "unavailable" ? authority.why : "Recruiter may not do this.");
  if (rank(authority.level) <= rank("propose")) return stop("permission_off", "“Prepare, send and sign the working agreement you approved” isn't on in Agent Controls.");
  const signing = signingStatus();
  if (!signing.configured || signing.provider !== HOSTED) return stop("signing", "Signing in Selestial isn't set up now.");
  if (step === "sign") return null;
  // A copy goes out only while the role still says what the Owner read. One already out is judged by its own words.
  if (canonical(roleAgreementTerms(need)) !== canonical(row.roleTerms) || need.engagement !== row.engagement || !need.compensation || canonical(need.compensation.pay) !== canonical(row.pay)) return stale("role_changed", "The role, or what it pays, changed since its agreement was approved.");
  const type = await typeFor(ctx, company, need.engagement);
  if (type?.key !== row.docType) return stale("type_changed", "Your onboarding asks new workers for another kind of agreement now.");
  return null;
}

// ── For each person ──────────────────────────────────────────────────────────────────────────────

/** Whether this worker has one of this kind already. Whatever became of it (sent, declined, withdrawn, a draft someone started), what happens next is a person's. */
export async function hasAgreement(ctx: Ctx, cleaner: Pick<Doc<"cleaners">, "_id" | "companyId">, docType: string): Promise<boolean> {
  const links = await ctx.db.query("agreementLinks").withIndex("by_company_record", (q) => q.eq("companyId", cleaner.companyId).eq("table", "cleaners").eq("recordId", cleaner._id)).take(50);
  for (const link of links) {
    const other = await ctx.db.get(link.agreementId);
    if (other && other.docType === docType && other.archivedAt === undefined) return true;
  }
  return false;
}

export type Sent = { state: "sent" | "already" | "no"; words: string };

/**
 * Prepares and sends one new worker's agreement, once, exactly as the Owner approved it. Anything about this person that
 * the approval doesn't cover is a no with its reason, and the office does it as before.
 */
export async function sendStanding(ctx: MutationCtx, company: Doc<"companies">, handoff: Doc<"onboardingHandoffs">): Promise<Sent> {
  const no = (text: string): Sent => ({ state: "no", words: text });
  const need = await ctx.db.get(handoff.needId);
  const cleaner = await ctx.db.get(handoff.cleanerId);
  const row = need ? await standingFor(ctx, need) : null;
  if (!need || !row || !cleaner || cleaner.companyId !== company._id || handoff.companyId !== company._id) return no("No agreement is approved ahead for this role.");
  const now = Date.now();
  if (await hasAgreement(ctx, cleaner, row.docType)) return { state: "already", words: "There is already an agreement for them." };
  const problem = await standingProblem(ctx, company, need, row, "prepare", now);
  if (problem) return no(problem.words);
  if (handoff.status !== "open" || cleaner.status !== "onboarding" || (await ctx.db.get(handoff.applicationId))?.stage !== "onboarding_handoff") return no("They aren't in onboarding now.");
  if (handoff.returning || cleaner.rehireRestriction) return no("They have worked with you before, so their agreement is yours to prepare.");
  if (handoff.createdAt < row.from) return no("They accepted before you approved this agreement.");
  if (handoff.terms.engagement !== row.engagement || canonical(handoff.terms.pay) !== canonical(row.pay)) return no("Their offer's pay isn't what the approved agreement says.");
  const email = cleaner.email?.trim().toLowerCase();
  if (!email || !isEmailAddress(email)) return no("There is no email address to send their agreement to.");
  if (email === row.signer.email) return no("They have the same email address as the company's signer, so both couldn't sign.");
  const type = DOC_TYPE_BY_KEY.get(row.docType);
  const kit: Kit = { clauses: row.kit.clauses.map((clause) => ({ ...clause, flags: clause.flags as never })), extra: row.kit.extra };
  // The kept words still make the document that was read. If they ever don't, nothing goes out.
  if (!type || contentHash(sample(type, row.terms, kit, row.title).markdown) !== row.textHash) return no("The approved text couldn't be reproduced exactly, so nothing was sent.");
  const owner = (await ctx.db.get(row.signer.memberId))!;
  const record = { authority: "standing", standingId: row._id, standingVersion: row.version };
  const asOwner: StoreCtx = { ...ctx, company, member: owner, role: "owner" };

  const agreementId = await createAgreement(asOwner, {
    docType: row.docType, title: row.title, origin: "template", links: [{ table: "cleaners", id: cleaner._id }], kit, sourceTemplate: row.sourceTemplate,
    terms: { ...row.terms, workerName: cleaner.name, counterpartySigner: cleaner.name, engagementStart: localParts(handoff.createdAt, company.timezone).day },
    prefillGoverningState: false,
    parties: [
      { role: "worker", name: cleaner.name, email, signer: true, order: 1, record: { table: "cleaners", id: cleaner._id } },
      { role: "company", name: row.signer.name, email: row.signer.email, signer: true, order: 2 },
    ],
    author: { kind: "system" }, actor: RECRUITER,
    note: `Prepared by Recruiter from the agreement ${row.signer.name} approved for this role.`,
  });
  const version = (await ctx.db.query("agreementVersions").withIndex("by_company_agreement_version", (q) => q.eq("companyId", company._id).eq("agreementId", agreementId).eq("version", 1)).unique())!;
  // Approved ahead, and the record says so beside the name (`standing`).
  await ctx.db.patch(agreementId, { workflow: "approved", approvedVersion: 1, approvedHash: version.hash, approvedBy: row.signer.memberId, approvedAt: now, standing: { standingId: row._id, version: row.version, by: row.signer.memberId, at: row.approvedAt, hash: version.hash }, updatedAt: now });
  await recordEvent(ctx, { companyId: company._id, type: "agreement.approved", actor: RECRUITER, subject: { table: "agreements", id: agreementId }, data: { version: 1, ...record } });
  // A blocker here throws and undoes the draft with it: nothing is left half made.
  const requestId = await startRequest(asOwner, (await ctx.db.get(agreementId))!, { expiresInDays: 30, actor: RECRUITER, data: record });
  await ctx.scheduler.runAfter(0, internal.agreementSigning.dispatch, { requestId });
  const level = await authorityFor(ctx, company._id, SIGN_AHEAD, now);
  if (level.kind === "level") await reportAction(ctx, { companyId: company._id, agent: "recruiter", action: SIGN_AHEAD, level: level.level, subject: { table: "agreements", id: agreementId }, ref: agreementId, stage: "queued", kind: "standing_agreement", data: { cleanerId: cleaner._id } });
  return { state: "sent", words: "Their agreement was sent." };
}

/** Whether the worker an agreement was made for is still being hired for this role, or already works in it, with nothing against either. */
async function stillBeingHired(ctx: Ctx, agreement: Pick<Doc<"agreements">, "companyId" | "parties">, needId: Id<"hiringNeeds">): Promise<boolean> {
  const record = agreement.parties.find((party) => party.role === "worker")?.record;
  const cleanerId = record?.table === "cleaners" ? ctx.db.normalizeId("cleaners", record.id) : null;
  const cleaner = cleanerId ? await ctx.db.get(cleanerId) : null;
  if (!cleaner || cleaner.companyId !== agreement.companyId || cleaner.rehireRestriction) return false;
  for (const handoff of await ctx.db.query("onboardingHandoffs").withIndex("by_cleaner", (q) => q.eq("cleanerId", cleaner._id)).take(20)) {
    if (handoff.companyId !== agreement.companyId || handoff.needId !== needId) continue;
    const application = await ctx.db.get(handoff.applicationId);
    // Onboarding, on an application nobody closed.
    if (handoff.status === "open" && cleaner.status === "onboarding" && application?.stage === "onboarding_handoff") return true;
    // Hired and active: where the agreement doesn't hold work, they can sign it after they start.
    if (handoff.status === "complete" && cleaner.status === "ready" && application?.closure?.reason === "hired") return true;
  }
  return false;
}

/**
 * Someone stopped being hired: an agreement Recruiter sent them under an approval given ahead is withdrawn, so it can't be
 * signed any more. One the office prepared, or one both sides have signed, is left to a person.
 */
export async function withdrawStanding(ctx: MutationCtx, handoff: Pick<Doc<"onboardingHandoffs">, "companyId" | "cleanerId">, reason: string): Promise<void> {
  const links = await ctx.db.query("agreementLinks").withIndex("by_company_record", (q) => q.eq("companyId", handoff.companyId).eq("table", "cleaners").eq("recordId", handoff.cleanerId)).take(50);
  for (const link of links) {
    const agreement = await ctx.db.get(link.agreementId);
    if (!agreement?.standing) continue;
    const request = await openRequest(ctx, agreement);
    if (!request) continue;
    await ctx.db.patch(request._id, { status: "withdrawn", withdrawnAt: Date.now(), problem: reason.slice(0, 200) });
    await ctx.db.patch(agreement._id, { workflow: "withdrawn", updatedAt: Date.now() });
    await recordEvent(ctx, { companyId: agreement.companyId, type: "agreement.withdrawn", actor: RECRUITER, subject: { table: "agreementSignatureRequests", id: request._id }, data: { authority: "standing", standingId: agreement.standing.standingId, standingVersion: agreement.standing.version } });
    if (request.providerRequestId) await ctx.scheduler.runAfter(0, internal.agreementSigning.withdrawAtProvider, { requestId: request._id });
  }
}

export type Request = { request: Doc<"agreementSignatureRequests">; agreement: Doc<"agreements"> };

/**
 * Adds the Owner's signature after everyone else has signed, under the approval the copy was sent on and only while it
 * holds. The signature says when and how it was given. Anything else leaves the document waiting for the Owner.
 */
export async function signAhead(ctx: MutationCtx, r: Request): Promise<{ signed: boolean; completed: boolean }> {
  const no = { signed: false, completed: false };
  const agreement = await ctx.db.get(r.agreement._id);
  const request = await ctx.db.get(r.request._id);
  if (!agreement?.standing || !request?.providerRequestId || request.provider !== HOSTED || request.status !== "partially_signed") return no;
  const row = await ctx.db.get(agreement.standing.standingId);
  const company = await ctx.db.get(agreement.companyId);
  const need = row ? await ctx.db.get(row.needId) : null;
  if (!row || !company || !need || row.companyId !== agreement.companyId) return no;
  // Exactly the copy Recruiter prepared from the approved words. One a person has changed since is theirs to sign.
  if (agreement.standing.hash !== request.hash || agreement.approvedHash !== request.hash || agreement.approvedVersion !== request.version || agreement.currentVersion !== request.version) return no;
  if (!request.signers.every((signer) => signer.status === "signed" || signer.email === row.signer.email)) return no;
  // And only for someone still being hired: a withdrawal, a suspension or a restriction since it was sent is the Owner's to weigh.
  if (!(await stillBeingHired(ctx, agreement, need._id))) return no;
  const now = Date.now();
  if (await standingProblem(ctx, company, need, row, "sign", now)) return no;
  const link = (await ctx.db.query("agreementSigningLinks").withIndex("by_company_request", (q) => q.eq("companyId", agreement.companyId).eq("requestId", request._id)).take(20)).find((item) => item.signerEmail === row.signer.email);
  if (!link || link.signature || link.declined) return no;
  const record = { authority: "standing", standingId: row._id, standingVersion: row.version };
  await ctx.db.patch(link._id, { signature: { typedName: row.typedName, at: now, hash: request.hash, version: request.version, consent: row.consent, standing: { standingId: row._id, version: row.version, approvedAt: row.approvedAt } } });
  const result = await applyEvent(ctx, HOSTED, { eventId: `signed:${link._id}`, requestId: request.providerRequestId, type: "signed", signerEmail: row.signer.email, at: now });
  await recordEvent(ctx, { companyId: agreement.companyId, type: "agreement.signer_signed", actor: RECRUITER, subject: { table: "agreements", id: agreement._id }, data: { version: request.version, via: "standing_approval", ...record } });
  const level = await authorityFor(ctx, company._id, SIGN_AHEAD, now);
  if (level.kind === "level") await reportAction(ctx, { companyId: company._id, agent: "recruiter", action: SIGN_AHEAD, level: level.level, subject: { table: "agreements", id: agreement._id }, ref: `${agreement._id}:signed`, stage: "completed", kind: "standing_signature", data: {} });
  if (result.completed) await ctx.scheduler.runAfter(0, internal.hiringAgreement.signed, { agreementId: agreement._id });
  return { signed: true, completed: Boolean(result.completed) };
}

/** Ends an approval. What was already sent stays with the worker; the company's signature on it is then the Owner's to add. */
export async function endStanding(ctx: MutationCtx, row: Standing, status: "replaced" | "ended", by: Id<"members">, reason: string): Promise<void> {
  await ctx.db.patch(row._id, { status, endedAt: Date.now(), endedBy: by, endReason: reason });
}
