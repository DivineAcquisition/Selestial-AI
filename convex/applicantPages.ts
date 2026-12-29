/**
 * What an applicant can see and do through an applicant link, with no sign-in: fill in and submit the
 * application, choose an interview time, answer an offer. Every function goes through `applicantQuery`
 * or `applicantMutation`, so the token is the only way in and the link's own application is the only
 * record reached. No argument names an application, an applicant or a company.
 *
 * Reads change nothing: opening a link submits nothing and accepts nothing. A page for a link that has
 * expired or been revoked says so and shows none of the applicant's answers.
 */
import { deleteStored, discardUpload, freshUpload } from "./lib/uploads";
import { v } from "convex/values";

import type { Doc } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { applicantMutation, applicantQuery, type ApplicantAccess } from "./lib/builders";
import { notFound, userError } from "./lib/errors";
import { noteFirstGenuineApplicant } from "./lib/acquisition/applicants";
import { recordEvent, type Actor } from "./lib/events";
import { recordTextConsent } from "./lib/recruiter/consent";
import { firstName, isActive, setStage, settleTask, withdrawApplication } from "./lib/recruiter/applications";
import { assertSubmittable, ATTEST_WORDING, cleanAnswers, completion, shownAnswers, smsConsentWording, withFiles, type Field } from "./lib/recruiter/form";
import { applicationFields, presentation, sessionOf as formSessionOf } from "./lib/recruiter/forms";
import { bookSlot, cancelInterviewTime, liveInterview, openSlots } from "./lib/recruiter/interviews";
import { answerOffer, liveOffer, payWords } from "./lib/recruiter/offers";
import { answersValidator, type Answers, type Fact } from "./lib/recruiter/schema";
import { runScreening } from "./lib/recruiter/screening";
import { takeAnswers } from "./lib/recruiter/match/clarify";
import { autoHiringOn, policyFor } from "./lib/recruiter/match/policy";
import { pinsFor, rubricInForce, rubricVersion } from "./lib/recruiter/match/store";
import { revokeApplicantLink } from "./lib/recruiter/links";
import { DAY } from "./lib/recruiter/settings";
import { clock, dayName } from "./lib/time";
import { admitFile } from "./lib/files/intake";

const MAX_FILES = 3;
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const FILE_TYPES = ["application/pdf", "application/msword", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "text/plain", "image/jpeg", "image/png"];

const asApplicant = (ctx: ApplicantAccess): Actor => ({ kind: "applicant", applicantId: ctx.applicant._id, linkId: ctx.link._id });

async function needOf(ctx: (QueryCtx | MutationCtx) & ApplicantAccess): Promise<Doc<"hiringNeeds">> {
  const need = ctx.application.needId ? await ctx.db.get(ctx.application.needId) : null;
  if (!need || need.companyId !== ctx.companyId) notFound();
  return need;
}

async function sessionOf(ctx: (QueryCtx | MutationCtx) & ApplicantAccess) {
  return formSessionOf(ctx, ctx.application);
}

async function fieldsOf(ctx: (QueryCtx | MutationCtx) & ApplicantAccess, need: Doc<"hiringNeeds">) {
  return applicationFields(ctx, ctx.application, need, ctx.company.name);
}

const fileKind = (field: Field): "resume" | "supporting" => (field.options?.[0] === "resume" ? "resume" : "supporting");

async function filesOf(ctx: (QueryCtx | MutationCtx) & ApplicantAccess) {
  return ctx.db
    .query("applicantAttachments")
    .withIndex("by_company_application", (q) => q.eq("companyId", ctx.companyId).eq("applicationId", ctx.application._id))
    .take(20);
}

export type ApplyState = "open" | "submitted" | "withdrawn" | "closed" | "role_closed" | "expired" | "revoked";

function applyState(ctx: ApplicantAccess, need: Doc<"hiringNeeds">): ApplyState {
  if (ctx.application.submittedAt) return "submitted";
  if (ctx.application.stage === "withdrawn") return "withdrawn";
  if (!isActive(ctx.application)) return "closed";
  if (ctx.linkState !== "active") return ctx.linkState;
  return need.status === "open" ? "open" : "role_closed";
}

/** What we already know and are confident of, offered for the applicant to correct. A job board's forwarding address is not shown as theirs. */
function prefill(ctx: ApplicantAccess): Answers {
  const out: Answers = {};
  if (ctx.applicant.name) out.fullName = ctx.applicant.name;
  if (ctx.application.contact.status === "direct" && ctx.application.contact.address) out.email = ctx.application.contact.address;
  return out;
}

// ── The application ──────────────────────────────────────────────────────────────────────────────

/** What the role requires and how the answers are read, for a role screened by approved rules: said before anyone sends them. */
async function readBy(ctx: ApplicantAccess & QueryCtx, need: Doc<"hiringNeeds">, session: Doc<"formSessions"> | null): Promise<{ requires: string[]; notice: string | null }> {
  const rules = session ? (session.rubric !== undefined ? await rubricVersion(ctx, need, session.rubric) : null) : await rubricInForce(ctx, ctx.company, need);
  if (!rules) return { requires: [], notice: null };
  const policy = autoHiringOn(ctx.company) ? await policyFor(ctx, need) : null;
  const help = `Need help, or want to correct something after you send it? Reply to an email from ${ctx.company.name}.`;
  return {
    requires: rules.rubric.rules.filter((rule) => rule.use === "required").map((rule) => rule.label),
    notice: policy?.status === "active" && policy.maySendOffer
      ? `Software checks your answers against what the role requires. If they meet all of it, ${ctx.company.name}'s offer may be sent to you automatically. Anything else goes to a person: nobody is turned down by software. You can ask for a person to look at yours. ${help}`
      : `Software checks your answers against what the role requires, and a person at ${ctx.company.name} decides. ${help}`,
  };
}

/** The application page. Opening it changes nothing. */
export const application = applicantQuery({
  purpose: "apply",
  args: {},
  handler: async (ctx) => {
    const need = await needOf(ctx);
    const state = applyState(ctx, need);
    const base = { company: ctx.company.name, role: need.title, state, firstName: firstName(ctx.applicant.name) };
    // Once the page is not open, it says why and shows nothing the applicant entered.
    const { fields, sections, definition } = await fieldsOf(ctx, need);
    const look = await presentation(ctx, ctx.company, definition, need.title);
    if (state !== "open") return { ...base, look, form: null };
    const session = await sessionOf(ctx);
    const files = await filesOf(ctx);
    const answers = withFiles(fields, { ...prefill(ctx), ...(session?.answers ?? {}) }, files);
    return {
      ...base,
      look,
      form: {
        about: { responsibilities: need.responsibilities, location: need.location, availability: need.requiredAvailability, ...(await readBy(ctx, need, session)) },
        fields,
        sections,
        answers,
        files: files.map((file) => ({ attachmentId: file._id, kind: file.kind, field: file.field ?? (file.kind === "resume" ? "resume" : null), fileName: file.fileName })),
        maxFiles: MAX_FILES,
        savedAt: session?.savedAt ?? null,
        /** Goes up with every save, from any window, so a page can tell its copy is behind. */
        rev: session?.rev ?? 0,
        progress: completion(fields, answers),
        attestation: ATTEST_WORDING,
        linkExpiresAt: ctx.link.expiresAt,
      },
    };
  },
});

async function openForm(ctx: MutationCtx & ApplicantAccess) {
  const need = await needOf(ctx);
  const state = applyState(ctx, need);
  if (state === "submitted") throw userError("This application has already been submitted.");
  if (state !== "open") throw userError("This application is no longer open.", "not_allowed");
  return need;
}

/** One open window of the form, and how many saves it has sent, so one that arrives after a newer one is dropped. */
const windowValidator = v.object({ id: v.string(), seq: v.number() });

/** What was saved, with only what this window changed on top: an answer another window gave since is never put back. */
function merged(ctx: ApplicantAccess, session: Doc<"formSessions"> | null, args: { answers: Answers; cleared?: string[] }): Answers {
  const out: Answers = { ...(session?.answers ?? prefill(ctx)), ...args.answers };
  for (const key of args.cleared ?? []) if (args.answers[key] === undefined) delete out[key];
  return out;
}

const windowsAfter = (session: Doc<"formSessions"> | null, window: { id: string; seq: number } | undefined) => (window ? [...(session?.windows ?? []).filter((row) => row.id !== window.id), { id: window.id.slice(0, 40), seq: window.seq }].slice(-10) : session?.windows);

/**
 * Saves what the applicant has entered so far. They can leave and come back to it with the same link. `answers` is what
 * changed in this window and `cleared` what was emptied, so two windows, or a save that arrives late, never undo each
 * other: least of all a permission to text that was taken back.
 */
export const saveDraft = applicantMutation({
  purpose: "apply",
  action: "save",
  args: { answers: answersValidator, cleared: v.optional(v.array(v.string())), window: v.optional(windowValidator) },
  handler: async (ctx, args) => {
    const need = await openForm(ctx);
    const now = Date.now();
    const session = await sessionOf(ctx);
    const last = args.window ? session?.windows?.find((row) => row.id === args.window!.id) : undefined;
    // An earlier save from the same window, arriving after a later one: what it says is already out of date.
    if (session && last && args.window!.seq <= last.seq) return { savedAt: session.savedAt, rev: session.rev ?? 0 };
    const { fields, pin } = await fieldsOf(ctx, need);
    const answers = cleanAnswers(fields, merged(ctx, session, args));
    const rev = (session?.rev ?? 0) + 1;
    const windows = windowsAfter(session, args.window);
    if (session) await ctx.db.patch(session._id, { answers, savedAt: now, rev, ...(windows ? { windows } : {}) });
    else await ctx.db.insert("formSessions", { companyId: ctx.companyId, applicationId: ctx.application._id, answers, ...(await pinsFor(ctx, ctx.company, need, pin)), rev, ...(windows ? { windows } : {}), startedAt: now, savedAt: now });
    if (ctx.application.stage === "invited") {
      await setStage(ctx, ctx.application, "application_started", asApplicant(ctx), { formStartedAt: now, nextAction: { what: "Finish and submit the application form", by: "applicant", dueAt: ctx.link.expiresAt } });
    }
    // Permission to text is the applicant's own tick against the exact wording, with the number they gave. Unticking removes it.
    const consent = answers.smsConsent === true && typeof answers.phone === "string" ? { at: ctx.applicant.smsConsent?.phone === answers.phone ? ctx.applicant.smsConsent.at : now, wording: smsConsentWording(ctx.company.name), phone: answers.phone } : undefined;
    if (JSON.stringify(consent) !== JSON.stringify(ctx.applicant.smsConsent)) await ctx.db.patch(ctx.applicant._id, { smsConsent: consent });
    await recordTextConsent(ctx, ctx.applicant, consent !== undefined, asApplicant(ctx), smsConsentWording(ctx.company.name));
    return { savedAt: now, rev };
  },
});

/** A one-time address to upload one file to. The file counts only once `attachFile` records it. */
export const fileUploadUrl = applicantMutation({
  purpose: "apply",
  action: "upload",
  args: {},
  handler: async (ctx) => {
    await openForm(ctx);
    if ((await filesOf(ctx)).length >= MAX_FILES) throw userError(`You can add up to ${MAX_FILES} files.`);
    return ctx.storage.generateUploadUrl();
  },
});

export const attachFile = applicantMutation({
  purpose: "apply",
  action: "upload",
  args: { storageId: v.id("_storage"), kind: v.union(v.literal("resume"), v.literal("supporting")), fileName: v.string(), clientKey: v.string(), field: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const need = await openForm(ctx);
    // A file answers one of the form's file questions. Without one named, it is the resume, as before file questions.
    const question = args.field ? (await fieldsOf(ctx, need)).fields.find((row) => row.key === args.field && row.kind === "file") : undefined;
    if (args.field && !question) {
      await discardUpload(ctx, args.storageId);
      throw userError("This form has no such file question.");
    }
    const kind = question ? fileKind(question) : args.kind;
    const clientKey = args.clientKey.trim().slice(0, 80);
    if (clientKey.length < 8) throw userError("This file could not be recorded. Try again.");
    const files = await filesOf(ctx);
    const existing = files.find((file) => file.clientKey === clientKey);
    if (existing) {
      if (existing.storageId !== args.storageId) await discardUpload(ctx, args.storageId);
      return { attachmentId: existing._id, duplicate: true };
    }
    const file = await freshUpload(ctx, args.storageId);
    if (!file) throw userError("That upload was not found. Try again.");
    // The type and size are checked on what was stored, not on what the browser said. The file is kept as data and never opened or run.
    if (!file.contentType || !FILE_TYPES.includes(file.contentType) || file.size > MAX_FILE_BYTES || files.length >= MAX_FILES) {
      await discardUpload(ctx, args.storageId);
      throw userError(`Files must be PDF, Word, plain text, JPG or PNG, 10 MB or smaller, and at most ${MAX_FILES}.`);
    }
    const admitted = await admitFile(ctx, { storageId: args.storageId, policy: "document", source: "applicant.file", companyId: ctx.companyId, fromLink: true });
    if ("refused" in admitted) {
      await discardUpload(ctx, args.storageId);
      throw userError(admitted.refused);
    }
    const fileName = args.fileName.replace(/[^\w .()-]+/g, "_").trim().slice(0, 120) || "file";
    const attachmentId = await ctx.db.insert("applicantAttachments", { companyId: ctx.companyId, applicationId: ctx.application._id, kind, ...(question ? { field: question.key } : {}), storageId: args.storageId, fileName, contentType: file.contentType, size: file.size, clientKey, uploadedAt: Date.now() });
    return { attachmentId, duplicate: false };
  },
});

export const removeFile = applicantMutation({
  purpose: "apply",
  action: "upload",
  args: { attachmentId: v.id("applicantAttachments") },
  handler: async (ctx, args) => {
    await openForm(ctx);
    const file = await ctx.db.get(args.attachmentId);
    if (!file || file.companyId !== ctx.companyId || file.applicationId !== ctx.application._id) notFound();
    await ctx.db.delete(file._id);
    await deleteStored(ctx, file.storageId);
    return null;
  },
});

/** Submits the application. It is its own request: nothing is submitted by opening or saving. */
export const submit = applicantMutation({
  purpose: "apply",
  action: "submit",
  args: { answers: answersValidator, attested: v.boolean(), cleared: v.optional(v.array(v.string())), rev: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const need = await openForm(ctx);
    if (!args.attested) throw userError("Please confirm that what you entered is true and complete.");
    const { fields, pin } = await fieldsOf(ctx, need);
    const session = await sessionOf(ctx);
    // They check what they're sending on the last step. If another window changed something since, they check it again.
    if (args.rev !== undefined && session && (session.rev ?? 0) !== args.rev) throw userError("Your application was changed in another window. We've brought your latest answers here: check them and send it again.");
    // Only what the applicant was shown is kept, and file questions are answered by the files recorded.
    const answers = withFiles(fields, shownAnswers(fields, cleanAnswers(fields, merged(ctx, session, args))), await filesOf(ctx));
    assertSubmittable(fields, answers);
    const now = Date.now();
    if (session) await ctx.db.patch(session._id, { answers, savedAt: now, submittedAt: now, rev: (session.rev ?? 0) + 1 });
    else await ctx.db.insert("formSessions", { companyId: ctx.companyId, applicationId: ctx.application._id, answers, ...(await pinsFor(ctx, ctx.company, need, pin)), startedAt: now, savedAt: now, submittedAt: now });

    const where = "the application form, as the applicant wrote it";
    const said = (field: string, key: string): Fact[] => (typeof answers[key] === "string" || typeof answers[key] === "number" ? [{ field, value: String(answers[key]), from: "form", where }] : []);
    // A home address is kept as the answer; the record's location is only the city and state from it.
    const home = Array.isArray(answers.address) ? [answers.address[1], answers.address[2]].filter(Boolean).join(", ") : "";
    const location = typeof answers.city === "string" ? answers.city : home || undefined;
    const facts = [...ctx.application.facts.filter((fact) => fact.from !== "form"), ...said("name", "fullName"), ...said("email", "email"), ...said("phone", "phone"), ...(location ? [{ field: "location", value: location, from: "form" as const, where }] : []), ...said("experience_years", "experienceYears")];
    const email = typeof answers.email === "string" ? answers.email : undefined;
    const phone = typeof answers.phone === "string" ? answers.phone : undefined;
    // The address they typed on their own application is theirs. It is added to the evidence; the address the invitation reached stays on the record beside it.
    const contact = email
      ? { ...ctx.application.contact, status: "direct" as const, address: email, bouncedAt: email === ctx.application.contact.address ? ctx.application.contact.bouncedAt : undefined, evidence: [...ctx.application.contact.evidence.filter((entry) => !(entry.address === email && entry.where === where)), { address: email, kind: "direct" as const, where }].slice(-30) }
      : ctx.application.contact;
    await ctx.db.patch(ctx.applicant._id, { name: typeof answers.fullName === "string" ? answers.fullName : ctx.applicant.name, email: email ?? ctx.applicant.email, phone: phone ?? ctx.applicant.phone, location: location ?? ctx.applicant.location, smsConsent: answers.smsConsent === true && phone ? (ctx.applicant.smsConsent?.phone === phone ? ctx.applicant.smsConsent : { at: now, wording: smsConsentWording(ctx.company.name), phone }) : undefined });
    await recordTextConsent(ctx, ctx.applicant, answers.smsConsent === true && Boolean(phone), asApplicant(ctx), smsConsentWording(ctx.company.name));
    const fresh = (await ctx.db.get(ctx.application._id))!;
    await setStage(ctx, fresh, "application_submitted", asApplicant(ctx), { facts, contact, formStartedAt: fresh.formStartedAt ?? now, submittedAt: now, questionSince: undefined, nextAction: { what: "Screen the application", by: "recruiter", dueAt: now + DAY } });
    await settleTask(ctx, fresh, "decision", "The applicant submitted the application.");
    await recordEvent(ctx, { companyId: ctx.companyId, type: "application.form_submitted", actor: asApplicant(ctx), subject: { table: "applications", id: fresh._id } });
    await noteFirstGenuineApplicant(ctx, fresh._id);
    await runScreening(ctx, fresh._id);
    return { submittedAt: now };
  },
});

/** The applicant takes themselves out. */
export const withdraw = applicantMutation({
  purpose: "apply",
  action: "withdraw",
  args: {},
  handler: async (ctx) => {
    await withdrawApplication(ctx, ctx.application, asApplicant(ctx), "on the application page");
    return null;
  },
});

// ── A follow-up question ──────────────────────────────────────────────────────────────────────────

/** The questions left unanswered, asked again exactly as the application asked them. Opening it changes nothing. */
export const clarify = applicantQuery({
  purpose: "clarify",
  args: {},
  handler: async (ctx) => {
    const need = await needOf(ctx);
    const { fields, definition } = await fieldsOf(ctx, need);
    const base = { company: ctx.company.name, role: need.title, firstName: firstName(ctx.applicant.name), look: await presentation(ctx, ctx.company, definition, need.title) };
    const asks = ctx.link.asks ?? [];
    if (ctx.linkState !== "active" || !isActive(ctx.application)) return { ...base, state: ctx.link.lastAction === "answer" ? ("answered" as const) : ("closed" as const), fields: [] };
    // Conditions that hid a question are left out: it is asked here because it is missing. A knockout is not run again.
    return { ...base, state: "open" as const, fields: fields.filter((field) => asks.includes(field.key)).map(({ showIf, knockout, ...field }) => (void showIf, void knockout, { ...field, required: false })) };
  },
});

export const answerClarify = applicantMutation({
  purpose: "clarify",
  action: "answer",
  args: { answers: answersValidator },
  handler: async (ctx, args) => {
    if (!isActive(ctx.application)) throw userError("This application is no longer open.", "not_allowed");
    const { recorded } = await takeAnswers(ctx, ctx.application, ctx.link, args.answers, asApplicant(ctx));
    if (recorded === 0) throw userError("Answer at least one question, then send it.");
    await revokeApplicantLink(ctx, ctx.link, "The applicant answered.", asApplicant(ctx));
    return { recorded };
  },
});

// ── The interview ────────────────────────────────────────────────────────────────────────────────

const slotWords = (slot: { startsAt: number; endsAt: number }, timezone: string) => `${dayName(slot.startsAt, timezone)}, ${clock(slot.startsAt, timezone)} to ${clock(slot.endsAt, timezone)}`;

export const interview = applicantQuery({
  purpose: "interview",
  args: {},
  handler: async (ctx) => {
    const need = ctx.application.needId ? await ctx.db.get(ctx.application.needId) : null;
    const base = { company: ctx.company.name, role: need?.title ?? "your application", firstName: firstName(ctx.applicant.name), timezone: ctx.company.timezone };
    const current = await liveInterview(ctx, ctx.application);
    if (ctx.linkState !== "active" || !isActive(ctx.application) || !current || current.status === "awaiting_slots") return { ...base, state: (ctx.linkState !== "active" ? ctx.linkState : "closed") as "expired" | "revoked" | "closed", booked: null, slots: [] };
    const booked = current.startsAt && current.endsAt ? { when: slotWords({ startsAt: current.startsAt, endsAt: current.endsAt }, ctx.company.timezone), how: current.how ?? null, startsAt: current.startsAt } : null;
    const slots = (await openSlots(ctx, ctx.companyId, Date.now())).map((slot) => ({ slotId: slot._id, startsAt: slot.startsAt, when: slotWords(slot, ctx.company.timezone) }));
    // "confirmed" is said only when the time is really reserved. While a calendar is still being asked, the page says so.
    return { ...base, state: current.status as "proposed" | "reserving" | "confirmed", booked: current.status === "proposed" ? null : booked, slots };
  },
});

export const pickTime = applicantMutation({
  purpose: "interview",
  action: "pick_time",
  args: { slotId: v.id("interviewSlots") },
  handler: async (ctx, args) => {
    const current = await liveInterview(ctx, ctx.application);
    if (!current || current.status === "awaiting_slots") throw userError("There is no interview to schedule right now.");
    return bookSlot(ctx, current._id, args.slotId, asApplicant(ctx));
  },
});

export const cancelTime = applicantMutation({
  purpose: "interview",
  action: "cancel_time",
  args: {},
  handler: async (ctx) => {
    const current = await liveInterview(ctx, ctx.application);
    if (!current) throw userError("There is no scheduled interview to cancel.");
    await cancelInterviewTime(ctx, current._id, asApplicant(ctx), "Cancelled by the applicant on the interview page.");
    return null;
  },
});

// ── The offer ────────────────────────────────────────────────────────────────────────────────────

export const hiringOffer = applicantQuery({
  purpose: "hiring-offer",
  args: {},
  handler: async (ctx) => {
    const offers = await ctx.db
      .query("hiringOffers")
      .withIndex("by_company_application", (q) => q.eq("companyId", ctx.companyId).eq("applicationId", ctx.application._id))
      .order("desc")
      .take(5);
    const offer = offers.find((row) => row.status === "sent" || row.status === "accepted" || row.status === "declined") ?? null;
    const base = { company: ctx.company.name, firstName: firstName(ctx.applicant.name) };
    if (!offer) return { ...base, state: "closed" as const, terms: null };
    const state = offer.status === "accepted" ? ("accepted" as const) : offer.status === "declined" ? ("declined" as const) : ctx.linkState !== "active" || (offer.expiresAt !== undefined && Date.now() >= offer.expiresAt) ? ("expired" as const) : ("open" as const);
    // The terms are shown only while the offer can be answered, or after it was accepted.
    const terms = state === "open" || state === "accepted" ? { role: offer.terms.role, workerType: offer.terms.engagement === "contractor" ? "Independent contractor" : "Employee", pay: payWords(offer.terms.pay), startConditions: offer.terms.startConditions, expectations: offer.terms.expectations, respondBy: offer.expiresAt ?? null } : null;
    return { ...base, state, terms };
  },
});

export const acceptOffer = applicantMutation({
  purpose: "hiring-offer",
  action: "accept_offer",
  args: { onboardingEmailConsent: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    if (!(await liveOffer(ctx, ctx.application))) throw userError("This offer is no longer open.");
    return answerOffer(ctx, ctx.application, true, asApplicant(ctx), { onboardingEmailConsent: args.onboardingEmailConsent });
  },
});

export const declineOffer = applicantMutation({
  purpose: "hiring-offer",
  action: "decline_offer",
  args: {},
  handler: async (ctx) => {
    if (!(await liveOffer(ctx, ctx.application))) throw userError("This offer is no longer open.");
    return answerOffer(ctx, ctx.application, false, asApplicant(ctx));
  },
});
