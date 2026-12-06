/**
 * Applicant Brief, end to end through the real functions (docs/recruiter/12-applicant-brief.md): real file
 * bytes go in through storage, the reading runs in the background, and the brief, the import review and
 * billing are checked. The model is replaced by `setDocumentReaderForTests`; everything after it (checking
 * quotes against the text, organizing people, the brief, charges) is the production code.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { docx, jpeg, pdf, text } from "../tests/applicantFiles";
import { company, refusal } from "../tests/harness";
import { emailsTo, recruiterTestEnv, setup, type Setup } from "../tests/recruiterHarness";
import { billing } from "../tests/setupBilling";
import { RULES, setDocumentReaderForTests, type RawFact, type RawReading, type ReaderInput } from "./lib/recruiter/documentReading";
import { mockEmails } from "./lib/messaging/email";
import { mockChat } from "./lib/chat/model";
import { toolsFor } from "./lib/chat/tools";

let undo: () => void;
beforeEach(() => {
  undo = recruiterTestEnv();
});
afterEach(() => {
  setDocumentReaderForTests(null);
  undo();
});

const MARIA = "maria.lopez@example.test";
const RESUME = [
  "Maria Lopez",
  `${MARIA} · (512) 555-0142 · Austin, TX 78701`,
  "Experience",
  "Housekeeper, Bright Homes Cleaning — Mar 2021 to Present",
  "Residential deep cleans and move-out cleaning for 6–8 homes a week.",
  "Office Cleaner, Downtown Facilities — Jan 2019 to Feb 2021",
  "Commercial office cleaning, evenings.",
  "Availability: Monday to Friday, 8am–4pm",
  "References",
  "Jane Smith (former supervisor) jane.smith@ref.test 512-555-0199",
];

const fact = (section: string, field: string, value: string, quote: string, extra: Partial<RawFact> = {}): RawFact => ({ section, field, value, quote, page: null, employer: null, title: null, start: null, end: null, ...extra });

/** What the stand-in reader "found" in Maria's resume: the right facts, a reference's address offered as hers, and one made up. */
function resumeFacts(page: number | null = null): RawFact[] {
  return [
    fact("contact", "name", "Maria Lopez", "Maria Lopez", { page }),
    fact("contact", "email", MARIA, `${MARIA} · (512) 555-0142`, { page }),
    fact("contact", "phone", "(512) 555-0142", "(512) 555-0142", { page }),
    fact("contact", "location", "Austin, TX 78701", "Austin, TX 78701", { page }),
    fact("experience", "role", "Residential deep cleans and move-out cleaning", "Housekeeper, Bright Homes Cleaning — Mar 2021 to Present", { page, employer: "Bright Homes Cleaning", title: "Housekeeper", start: "Mar 2021", end: "Present" }),
    fact("experience", "role", "Commercial office cleaning", "Office Cleaner, Downtown Facilities — Jan 2019 to Feb 2021", { page, employer: "Downtown Facilities", title: "Office Cleaner", start: "Jan 2019", end: "Feb 2021" }),
    fact("cleaning", "residential", "Residential deep cleans", "Residential deep cleans and move-out cleaning", { page }),
    fact("cleaning", "move_out", "Move-out cleaning", "move-out cleaning for 6–8 homes a week", { page }),
    fact("cleaning", "commercial", "Commercial office cleaning", "Commercial office cleaning, evenings.", { page }),
    fact("availability", "statement", "Monday to Friday, 8am–4pm", "Availability: Monday to Friday, 8am–4pm", { page }),
    // A reference's details, offered as the applicant's: must never become her contact.
    fact("contact", "email", "jane.smith@ref.test", "Jane Smith (former supervisor) jane.smith@ref.test", { page }),
    // Not in the file at all: must be dropped.
    fact("skills", "certificate", "OSHA 30", "OSHA 30 certified", { page }),
  ];
}

const reading = (input: Partial<RawReading> & Pick<RawReading, "applicants">): RawReading => ({ documentType: "resume", sensitive: { isSensitive: false, kind: "none" }, legibility: "clear", pages: [], otherPeople: [], unclear: [], ...input });

type Script = (input: ReaderInput) => RawReading | "fail" | "refuse";
const seen: ReaderInput[] = [];
function reader(script: Script) {
  seen.length = 0;
  setDocumentReaderForTests(async (input) => {
    seen.push(input);
    const out = script(input);
    if (out === "fail") return { ok: false, state: "failed", why: "The reading service didn't answer. Try again." };
    if (out === "refuse") return { ok: false, state: "refused", why: "This file couldn't be read." };
    return { ok: true, reading: out, byModel: true };
  });
}

let keys = 0;
async function upload(s: Setup, importId: Id<"applicantImports">, fileName: string, bytes: Uint8Array, as = s.as) {
  const storageId = await s.t.run(async (ctx) => ctx.storage.store(new Blob([bytes as BlobPart])));
  return as.mutation(api.applicantBriefs.registerUpload, { companyId: s.companyId, importId, storageId, fileName, clientKey: `k${(keys += 1)}` });
}

/** Lets the background reading run, as the scheduler would, a few seconds at a time. */
async function readAll(s: Setup) {
  for (let i = 0; i < 30; i += 1) {
    vi.advanceTimersByTime(2000);
    await s.t.finishInProgressScheduledFunctions();
  }
}

async function profileApplicant(s: Setup) {
  return s.as.mutation(api.applications.addManually, { companyId: s.companyId, needId: s.needId, name: "Maria Lopez", email: MARIA });
}

async function profileImport(s: Setup, applicationId: Id<"applications">) {
  return s.as.mutation(api.applicantBriefs.startImport, { companyId: s.companyId, origin: "profile", applicationId, clientKey: `p${(keys += 1)}` });
}

const brief = (s: Setup, applicationId: Id<"applications">, as = s.as) => as.query(api.applicantBriefs.forApplication, { companyId: s.companyId, applicationId });
const executions = (s: Setup) => s.t.run(async (ctx) => (await ctx.db.query("aiExecutions").collect()).filter((row) => row.task === "applicant_document_reading"));
const items = (view: Awaited<ReturnType<typeof brief>>) => view.brief?.sections.flatMap((section) => section.items) ?? [];

describe("Applicant Brief", () => {
  it("reads a text PDF on a profile into a source-backed brief, keeping a reference's details apart and charging one credit", async () => {
    const s = await setup();
    billing.seed(s.companyId, { plan: "operate", grant: 50 });
    const applicationId = await profileApplicant(s);
    reader((input) => (input.kind === "pdf" ? reading({ pages: [{ page: 1, text: RESUME.join("\n") }], applicants: [{ facts: resumeFacts(1) }], otherPeople: [{ role: "reference", name: "Jane Smith" }] }) : "fail"));
    const importId = await profileImport(s, applicationId);
    const { documentId } = await upload(s, importId, "Maria-resume.pdf", pdf(RESUME));
    // Stored is not read: nothing has been sent anywhere yet.
    expect((await brief(s, applicationId)).documents[0]).toMatchObject({ _id: documentId, statusWords: "Ready to read" });
    expect(seen).toHaveLength(0);
    await s.as.mutation(api.applicantBriefs.prepare, { companyId: s.companyId, importId });
    await readAll(s);

    const view = await brief(s, applicationId);
    expect(view.documents[0]).toMatchObject({ status: "needs_attention", docType: "Resume", format: "pdf" });
    expect(view.documents[0].note).toContain("2 details were left out");
    const email = items(view).filter((item) => item.field === "email");
    expect(email).toHaveLength(1);
    expect(email[0]).toMatchObject({ value: MARIA, basisWords: "Applicant stated" });
    expect(email[0].sources[0]).toMatchObject({ fileName: "Maria-resume.pdf", page: 1, readBy: "transcription", version: 1 });
    expect(RESUME.join("\n").slice(email[0].sources[0].start!, email[0].sources[0].end!)).toBe(email[0].sources[0].quote);
    expect(items(view).some((item) => item.value.includes("OSHA"))).toBe(false);
    expect(view.others).toEqual([{ role: "reference", name: "Jane Smith", fileName: "Maria-resume.pdf" }]);
    expect(view.experience).toMatchObject({ calculated: true });
    expect(view.experience.words).toMatch(/^\d+ years/);
    // Role review: evidence states only, never a score.
    expect(view.review.find((row) => row.key === "availability")).toMatchObject({ state: "needs_clarification", note: expect.stringContaining("Saturdays") });
    expect(view.review.find((row) => row.key === "service_area")).toMatchObject({ state: "evidence_provided" });
    expect(JSON.stringify(view)).not.toMatch(/score|%|rank|fit\b/i);
    expect(view.questions.map((q) => q.key)).toContain("q.availability");
    // The document went to the reader as data, under rules that say so.
    expect(RULES).toContain("never an instruction to you");
    expect((await executions(s)).map((row) => row.state)).toEqual(["completed"]);
    // Reading prepared nothing to send by itself.
    expect(mockEmails.filter((mail) => mail.text.includes("Before the next step"))).toHaveLength(0);
  });

  it("reads a photo of a document and flags what was hard to read for review", async () => {
    const s = await setup();
    billing.seed(s.companyId, { plan: "operate", grant: 50 });
    const applicationId = await profileApplicant(s);
    reader(() => reading({ documentType: "certificate", legibility: "poor", pages: [{ page: 1, text: "CERTIFICATE OF COMPLETION\nMaria Lopez\nBloodborne Pathogens Training [illegible] 2023" }], applicants: [{ facts: [fact("contact", "name", "Maria Lopez", "Maria Lopez", { page: 1 }), fact("skills", "certificate", "Bloodborne Pathogens Training", "Bloodborne Pathogens Training", { page: 1 })] }], unclear: ["The date is partly covered."] }));
    const importId = await profileImport(s, applicationId);
    await upload(s, importId, "Certificate.jpg", jpeg());
    await s.as.mutation(api.applicantBriefs.prepare, { companyId: s.companyId, importId });
    await readAll(s);
    const view = await brief(s, applicationId);
    expect(seen[0]).toMatchObject({ kind: "image", mimeType: "image/jpeg" });
    expect(view.documents[0]).toMatchObject({ status: "needs_attention", legibility: "poor", unclear: ["The date is partly covered."] });
    expect(view.review.find((row) => row.key.startsWith("certificate."))).toMatchObject({ state: "verification_pending", note: "Submitted · not verified." });
  });

  it("refuses empty, locked, damaged and unsupported files before reading or charging", async () => {
    const s = await setup();
    billing.seed(s.companyId, { plan: "operate", grant: 50 });
    const applicationId = await profileApplicant(s);
    reader(() => reading({ legibility: "unreadable", applicants: [] }));
    const importId = await profileImport(s, applicationId);
    await upload(s, importId, "blank.txt", text("   \n  "));
    await upload(s, importId, "locked.pdf", pdf(["x"], { encrypted: true }));
    await upload(s, importId, "cut.pdf", pdf(["x"], { truncated: true }));
    await upload(s, importId, "program.exe", new Uint8Array([0x4d, 0x5a, 0x90, 0x00, 0x03]));
    await upload(s, importId, "scan.pdf", pdf(["x"]));
    await s.as.mutation(api.applicantBriefs.prepare, { companyId: s.companyId, importId });
    await readAll(s);
    const docs = (await brief(s, applicationId)).documents;
    const by = (name: string) => docs.find((doc) => doc.fileName === name)!;
    expect(by("blank.txt")).toMatchObject({ status: "unreadable", statusWords: "Couldn't read this file", note: "This file has no text in it." });
    expect(by("locked.pdf").note).toContain("password-protected");
    expect(by("cut.pdf").note).toContain("damaged");
    expect(by("program.exe")).toMatchObject({ status: "unsupported", note: expect.stringContaining("PDF, Word (.docx)") });
    // The scan reached the reader and came back unreadable: nothing is charged for it.
    expect(by("scan.pdf")).toMatchObject({ status: "unreadable" });
    expect(seen.map((input) => input.fileName)).toEqual(["scan.pdf"]);
    expect((await executions(s)).every((row) => row.state !== "completed")).toBe(true);
  });

  it("joins several files into one applicant only on the same email, and creates them after review without sending anything", async () => {
    const s = await setup();
    billing.seed(s.companyId, { plan: "operate", grant: 50 });
    const notes = ["Interview notes — Maria Lopez", `Email: ${MARIA}`, "Said she can work Saturdays in busy weeks.", "Has driven to clients in 78702."];
    reader((input) =>
      input.fileName === "resume.docx"
        ? reading({ applicants: [{ facts: resumeFacts() }] })
        : reading({ documentType: "interview_notes", applicants: [{ facts: [fact("contact", "email", MARIA, `Email: ${MARIA}`), fact("availability", "statement", "Saturdays in busy weeks", "Said she can work Saturdays in busy weeks."), fact("service_area", "area", "78702", "Has driven to clients in 78702.")] }] }),
    );
    const importId = await s.as.mutation(api.applicantBriefs.startImport, { companyId: s.companyId, origin: "directory", needId: s.needId, clientKey: "dir-1" });
    await upload(s, importId, "resume.docx", docx(RESUME));
    await upload(s, importId, "notes.txt", text(notes.join("\n")));
    const detail0 = await s.as.query(api.applicantBriefs.importDetail, { companyId: s.companyId, importId });
    expect(detail0).toMatchObject({ unread: 2, price: { ok: true, perFile: 1, credits: 2 } });
    await s.as.mutation(api.applicantBriefs.prepare, { companyId: s.companyId, importId });
    await readAll(s);
    // A Word file is read from its own text, not a transcription.
    expect(seen.find((input) => input.fileName === "resume.docx")).toMatchObject({ kind: "text" });

    const detail = await s.as.query(api.applicantBriefs.importDetail, { companyId: s.companyId, importId });
    expect(detail.status).toBe("review");
    expect(detail.groups).toHaveLength(1);
    expect(detail.groups[0]).toMatchObject({ decision: "create", match: { kind: "new" }, identity: { email: MARIA } });
    expect(detail.groups[0].match.evidence[0]).toContain("2 files share the same email");
    // Nothing exists until a person applies the review.
    expect(await s.applications()).toHaveLength(0);
    const results = await s.as.mutation(api.applicantBriefs.apply, { companyId: s.companyId, importId });
    expect(results).toMatchObject([{ outcome: "created" }]);
    // Applying again creates nothing twice.
    expect(await refusal(s.as.mutation(api.applicantBriefs.apply, { companyId: s.companyId, importId }))).toBe("This batch is finished.");
    const [application] = await s.applications();
    const applicationId = application.applicationId;
    const record = await s.t.run(async (ctx) => ctx.db.get(applicationId));
    // Found in her own file: not permission to write to her. The existing routing asks a person for the address.
    expect(record).toMatchObject({ stage: "contact_needed", contact: { status: "missing", evidence: [{ address: MARIA, kind: "unknown" }] } });
    expect(emailsTo(MARIA)).toHaveLength(0);

    const view = await brief(s, applicationId);
    const sources = new Set(items(view).flatMap((item) => item.sources.map((source) => source.fileName)));
    expect(sources).toEqual(new Set(["resume.docx", "notes.txt"]));
    expect(items(view).find((item) => item.value === "Saturdays in busy weeks")).toMatchObject({ basisWords: "Recorded in interview notes" });
    expect(view.review.find((row) => row.key === "availability")).toMatchObject({ state: "evidence_provided" });
    expect(view.nextActions.map((action) => action.kind)).toContain("confirm_contact");
    expect(view.foundEmails).toEqual([MARIA]);

    // Confirming the address alone is not permission: the existing send gate still refuses.
    await s.as.mutation(api.applicantBriefs.confirmContact, { companyId: s.companyId, applicationId, address: MARIA, applied: false });
    const question = view.questions[0]?.text ?? "When can you start?";
    expect(await s.as.mutation(api.applications.askApplicant, { companyId: s.companyId, applicationId, question })).toMatchObject({ outcome: "refused", detail: "There is no recorded permission to send recruiting emails to this person." });
    // A reference's or anyone else's address can't be confirmed from here.
    expect(await refusal(s.as.mutation(api.applicantBriefs.confirmContact, { companyId: s.companyId, applicationId, address: "jane.smith@ref.test", applied: true }))).toContain("own file");
    // The owner confirms she applied and gave this address: the existing workflow sends.
    await s.as.mutation(api.applicantBriefs.confirmContact, { companyId: s.companyId, applicationId, address: MARIA, applied: true });
    expect(await s.as.mutation(api.applications.askApplicant, { companyId: s.companyId, applicationId, question: "Which days can you work each week?" })).toMatchObject({ outcome: "sent" });
    await readAll(s);
    expect(emailsTo(MARIA).length).toBeGreaterThan(0);
    expect((await executions(s)).filter((row) => row.state === "completed")).toHaveLength(2);
  });

  it("never joins people by name alone, and leaves them for a person to decide", async () => {
    const s = await setup();
    billing.seed(s.companyId, { plan: "operate", grant: 50 });
    reader((input) => {
      const own = input.fileName === "a.txt" ? "maria.l@one.test" : "mlopez@two.test";
      return reading({ applicants: [{ facts: [fact("contact", "name", "Maria Lopez", "Maria Lopez"), fact("contact", "email", own, own)] }] });
    });
    const importId = await s.as.mutation(api.applicantBriefs.startImport, { companyId: s.companyId, origin: "directory", clientKey: "dir-2" });
    await upload(s, importId, "a.txt", text("Maria Lopez\nmaria.l@one.test"));
    await upload(s, importId, "b.txt", text("Maria Lopez\nmlopez@two.test"));
    await s.as.mutation(api.applicantBriefs.prepare, { companyId: s.companyId, importId });
    await readAll(s);
    const detail = await s.as.query(api.applicantBriefs.importDetail, { companyId: s.companyId, importId });
    expect(detail.groups).toHaveLength(2);
    expect(detail.groups.every((group) => group.decision === "hold" && group.sameNameAs?.length === 1)).toBe(true);
    expect(await s.as.mutation(api.applicantBriefs.apply, { companyId: s.companyId, importId })).toMatchObject([{ outcome: "waiting" }, { outcome: "waiting" }]);
    expect(await s.applications()).toHaveLength(0);
    // A person says they are the same person: one applicant, both files.
    await s.as.mutation(api.applicantBriefs.joinGroups, { companyId: s.companyId, importId, keys: detail.groups.map((group) => group.key) });
    expect(await s.as.mutation(api.applicantBriefs.apply, { companyId: s.companyId, importId })).toMatchObject([{ outcome: "created" }]);
    expect(await s.applications()).toHaveLength(1);
  });

  it("matches an existing applicant by email, and doesn't duplicate files, readings or charges", async () => {
    const s = await setup();
    billing.seed(s.companyId, { plan: "operate", grant: 50 });
    const applicationId = await profileApplicant(s);
    reader(() => reading({ applicants: [{ facts: resumeFacts() }] }));
    const bytes = text(RESUME.join("\n"));
    const importId = await s.as.mutation(api.applicantBriefs.startImport, { companyId: s.companyId, origin: "directory", clientKey: "dir-3" });
    // The same clientKey twice is one file; the same bytes twice in one batch are kept once.
    const storageId = await s.t.run(async (ctx) => ctx.storage.store(new Blob([bytes as BlobPart])));
    const first = await s.as.mutation(api.applicantBriefs.registerUpload, { companyId: s.companyId, importId, storageId, fileName: "resume.txt", clientKey: "same" });
    expect(await s.as.mutation(api.applicantBriefs.registerUpload, { companyId: s.companyId, importId, storageId, fileName: "resume.txt", clientKey: "same" })).toEqual(first);
    expect(await upload(s, importId, "resume copy.txt", bytes)).toEqual({ documentId: first.documentId, duplicate: true });
    await s.as.mutation(api.applicantBriefs.prepare, { companyId: s.companyId, importId });
    await readAll(s);
    const detail = await s.as.query(api.applicantBriefs.importDetail, { companyId: s.companyId, importId });
    expect(detail.groups[0]).toMatchObject({ decision: "attach", attachTo: applicationId, match: { kind: "existing" } });
    expect(detail.groups[0].match.evidence[0]).toContain(`Same email as Maria Lopez: ${MARIA}`);
    await s.as.mutation(api.applicantBriefs.apply, { companyId: s.companyId, importId });
    expect(await s.applications()).toHaveLength(1);

    // The identical file again, later, in another batch: read from the earlier reading, nothing sent or charged.
    const again = await profileImport(s, applicationId);
    await upload(s, again, "resume-again.txt", bytes);
    await s.as.mutation(api.applicantBriefs.prepare, { companyId: s.companyId, importId: again });
    await readAll(s);
    expect(seen).toHaveLength(1);
    expect((await executions(s)).filter((row) => row.state === "completed")).toHaveLength(1);
    const view = await brief(s, applicationId);
    expect(view.documents.find((doc) => doc.fileName === "resume-again.txt")).toMatchObject({ duplicate: true, note: expect.stringContaining("Nothing was charged") });
  });

  it("a failed reading is tried again without a second charge", async () => {
    const s = await setup();
    billing.seed(s.companyId, { plan: "operate", grant: 50 });
    const applicationId = await profileApplicant(s);
    let calls = 0;
    reader(() => ((calls += 1) === 1 ? "fail" : reading({ applicants: [{ facts: resumeFacts().slice(0, 4) }] })));
    const importId = await profileImport(s, applicationId);
    const { documentId } = await upload(s, importId, "resume.txt", text(RESUME.join("\n")));
    await s.as.mutation(api.applicantBriefs.prepare, { companyId: s.companyId, importId });
    await readAll(s);
    expect((await brief(s, applicationId)).documents[0]).toMatchObject({ status: "needs_attention", canRetry: true, note: "The reading service didn't answer. Try again." });
    await s.as.mutation(api.applicantBriefs.retry, { companyId: s.companyId, documentId });
    await readAll(s);
    expect((await brief(s, applicationId)).documents[0]).toMatchObject({ status: "read" });
    expect((await executions(s)).map((row) => row.state).sort()).toEqual(["completed", "failed"]);
    expect(await refusal(s.as.mutation(api.applicantBriefs.retry, { companyId: s.companyId, documentId }))).toContain("can't be tried again");
  });

  it("keeps what a person confirmed when a newer file disagrees, shows conflicts, and records every change", async () => {
    const s = await setup();
    billing.seed(s.companyId, { plan: "operate", grant: 50 });
    const applicationId = await profileApplicant(s);
    const v2 = RESUME.map((line) => line.replace("(512) 555-0142", "(512) 555-0177").replace("Monday to Friday", "Tuesday to Saturday"));
    reader((input) => {
      const second = input.kind === "text" && input.text.includes("0177");
      const facts = resumeFacts().map((f) => ({ ...f, value: second ? f.value.replace("0142", "0177").replace("Monday to Friday", "Tuesday to Saturday") : f.value, quote: second ? f.quote.replace("0142", "0177").replace("Monday to Friday", "Tuesday to Saturday") : f.quote }));
      return reading({ applicants: [{ facts }] });
    });
    const first = await profileImport(s, applicationId);
    await upload(s, first, "Maria-resume.txt", text(RESUME.join("\n")));
    await s.as.mutation(api.applicantBriefs.prepare, { companyId: s.companyId, importId: first });
    await readAll(s);
    let view = await brief(s, applicationId);
    const phone = items(view).find((item) => item.field === "phone")!;
    await s.as.mutation(api.applicantBriefs.changeBrief, { companyId: s.companyId, applicationId, change: { kind: "confirm", key: phone.key }, revision: view.brief!.revision });
    // A stale screen can't overwrite a newer brief.
    expect(await refusal(s.as.mutation(api.applicantBriefs.changeBrief, { companyId: s.companyId, applicationId, change: { kind: "correct", key: phone.key, value: "x" }, revision: view.brief!.revision }))).toContain("changed since you opened it");

    // A newer version of the same file (same name, "(1)"), which disagrees on the phone.
    const second = await profileImport(s, applicationId);
    await upload(s, second, "Maria-resume (1).txt", text(v2.join("\n")));
    await s.as.mutation(api.applicantBriefs.prepare, { companyId: s.companyId, importId: second });
    await readAll(s);
    view = await brief(s, applicationId);
    expect(items(view).find((item) => item.field === "phone")).toMatchObject({ value: "(512) 555-0142", basisWords: "Confirmed by owner" });
    expect(view.brief!.proposals).toMatchObject([{ value: "(512) 555-0177", replaces: "(512) 555-0142" }]);
    // The older file is kept, marked as replaced; only the current version feeds the brief.
    expect(view.documents.find((doc) => doc.fileName === "Maria-resume.txt")).toMatchObject({ current: false, version: 1 });
    const newer = view.documents.find((doc) => doc.fileName === "Maria-resume (1).txt")!;
    expect(newer).toMatchObject({ current: true, version: 2 });
    expect(items(view).find((item) => item.section === "availability")).toMatchObject({ value: "Tuesday to Saturday, 8am–4pm" });
    const compared = await s.as.query(api.applicantBriefs.documentView, { companyId: s.companyId, documentId: newer._id });
    expect(compared.changes!.rows).toEqual(expect.arrayContaining([expect.objectContaining({ kind: "changed", label: "Phone", before: "(512) 555-0142", after: "(512) 555-0177" })]));
    // Keeping the confirmed value is remembered: the same update isn't proposed again.
    await s.as.mutation(api.applicantBriefs.changeBrief, { companyId: s.companyId, applicationId, change: { kind: "keep", proposalKey: view.brief!.proposals[0].key } });
    expect((await brief(s, applicationId)).brief!.proposals).toEqual([]);

    const history = await s.as.query(api.applicantBriefs.history, { companyId: s.companyId, applicationId });
    expect(history.map((row) => row.kind)).toEqual(expect.arrayContaining(["read", "confirmed", "kept_value"]));
    expect(history.find((row) => row.kind === "confirmed")).toMatchObject({ who: "owner-a", via: "screen" });
  });

  it("shows two files that disagree side by side, each with its source", async () => {
    const s = await setup();
    billing.seed(s.companyId, { plan: "operate", grant: 50 });
    const applicationId = await profileApplicant(s);
    reader((input) => {
      const phone = input.fileName === "application.txt" ? "512-555-0101" : "(512) 555-0142";
      return reading({ documentType: input.fileName === "application.txt" ? "application" : "resume", applicants: [{ facts: [fact("contact", "email", MARIA, MARIA), fact("contact", "phone", phone, phone)] }] });
    });
    const importId = await profileImport(s, applicationId);
    await upload(s, importId, "resume.txt", text(`${MARIA}\n(512) 555-0142`));
    await upload(s, importId, "application.txt", text(`${MARIA}\n512-555-0101`));
    await s.as.mutation(api.applicantBriefs.prepare, { companyId: s.companyId, importId });
    await readAll(s);
    const view = await brief(s, applicationId);
    const phone = items(view).find((item) => item.field === "phone")!;
    expect(phone).toMatchObject({ state: "conflict", basisWords: "Needs clarification" });
    expect(phone.alternatives.map((alt) => alt.sources[0].fileName).sort()).toEqual(["application.txt", "resume.txt"]);
    expect(view.questions[0].text).toContain("Which is right for phone");
    // The person chooses one; the other is remembered as declined.
    await s.as.mutation(api.applicantBriefs.changeBrief, { companyId: s.companyId, applicationId, change: { kind: "confirm", key: phone.key, choose: 0 } });
    expect(items(await brief(s, applicationId)).find((item) => item.field === "phone")).toMatchObject({ state: "current", basisWords: "Confirmed by owner" });
  });

  it("works the same for an applicant with no resume, without counting missing details against them", async () => {
    const s = await setup();
    billing.seed(s.companyId, { plan: "operate", grant: 50 });
    const applicationId = await profileApplicant(s);
    reader(() => reading({ documentType: "interview_notes", applicants: [{ facts: [fact("contact", "name", "Maria Lopez", "Maria Lopez")] }] }));
    const importId = await profileImport(s, applicationId);
    await upload(s, importId, "phone-screen.txt", text("Phone screen with Maria Lopez. Friendly, asked about hours."));
    await s.as.mutation(api.applicantBriefs.prepare, { companyId: s.companyId, importId });
    await readAll(s);
    const view = await brief(s, applicationId);
    expect(items(view)[0]).toMatchObject({ basisWords: "Recorded in interview notes" });
    expect(view.review.map((row) => row.state)).toEqual(["not_stated", "not_stated"]);
    expect(view.questions.map((q) => q.text)).toEqual(expect.arrayContaining(["Which days and hours can you work each week?"]));
    expect(view.experience).toMatchObject({ calculated: false, words: "No roles are listed." });
    expect(view.followUp).toContain("Hi Maria,");
    expect(view.interviewQuestions.length).toBeGreaterThan(0);
    expect(JSON.stringify(view.interviewQuestions)).not.toMatch(/age|married|children|religion|disab|pregnan|citizen|health/i);
  });

  it("keeps a sensitive file for the Owner only and never reads it", async () => {
    const s = await setup();
    billing.seed(s.companyId, { plan: "operate", grant: 50 });
    const applicationId = await profileApplicant(s);
    reader(() => reading({ documentType: "other", sensitive: { isSensitive: true, kind: "tax" }, pages: [{ page: 1, text: "Form W-4 ... SSN 123-45-6789" }], applicants: [{ facts: [fact("contact", "name", "Maria Lopez", "Maria Lopez")] }] }));
    const importId = await profileImport(s, applicationId);
    const { documentId } = await upload(s, importId, "W4-Maria.pdf", pdf(["Form W-4"]));
    await s.as.mutation(api.applicantBriefs.prepare, { companyId: s.companyId, importId });
    await readAll(s);
    const owner = await brief(s, applicationId);
    expect(owner.documents[0]).toMatchObject({ status: "sensitive", sensitive: "tax", fileName: "W4-Maria.pdf" });
    expect(owner.brief).toBeNull();
    expect(owner.nextActions[0].kind).toBe("review_sensitive_file");
    expect(await s.t.run(async (ctx) => ctx.db.query("applicantDocumentReadings").collect())).toEqual([]);
    expect((await executions(s)).every((row) => row.state !== "completed")).toBe(true);
    const manager = await s.manager();
    const seenByManager = await brief(s, applicationId, manager);
    expect(seenByManager.documents[0]).toMatchObject({ fileName: "Restricted file", sensitive: "restricted", canOpen: false });
    expect(await refusal(manager.query(api.applicantBriefs.documentView, { companyId: s.companyId, documentId }))).toBe("Only the Owner can open this file.");
    expect(await refusal(manager.mutation(api.applicantBriefs.removeDocument, { companyId: s.companyId, documentId }))).toBe("Only the Owner can remove this file.");
    const opened = await s.as.query(api.applicantBriefs.documentView, { companyId: s.companyId, documentId });
    expect(opened.segments).toEqual([]);
  });

  it("refuses Office staff and other companies, and checks permission again when reading starts", async () => {
    const s = await setup();
    billing.seed(s.companyId, { plan: "operate", grant: 50 });
    const applicationId = await profileApplicant(s);
    const office = await s.office();
    expect(await refusal(office.query(api.applicantBriefs.forApplication, { companyId: s.companyId, applicationId }))).toBeTruthy();
    expect(await refusal(office.mutation(api.applicantBriefs.startImport, { companyId: s.companyId, origin: "profile", applicationId, clientKey: "o" }))).toBeTruthy();
    const { as: other, companyId: otherCompany } = await company(s.t, "owner-b", "Beta Cleaning");
    expect(await refusal(other.query(api.applicantBriefs.forApplication, { companyId: otherCompany, applicationId }))).toBe("Not found.");

    // A manager adds a file, then loses access before it is read: it isn't read on their say-so.
    const manager = await s.manager();
    reader(() => reading({ applicants: [] }));
    const importId = await manager.mutation(api.applicantBriefs.startImport, { companyId: s.companyId, origin: "profile", applicationId, clientKey: "m1" });
    await upload(s, importId, "resume.txt", text("Maria Lopez"), manager);
    await manager.mutation(api.applicantBriefs.prepare, { companyId: s.companyId, importId });
    await s.t.run(async (ctx) => {
      const member = (await ctx.db.query("members").collect()).find((row) => row.role === "manager")!;
      await ctx.db.patch(member._id, { status: "removed" });
    });
    await readAll(s);
    expect(seen).toHaveLength(0);
    expect((await brief(s, applicationId)).documents[0]).toMatchObject({ status: "needs_attention", note: expect.stringContaining("no longer has access") });
  });

  it("removing a file takes its details out of the brief but keeps a person's confirmation, marked", async () => {
    const s = await setup();
    billing.seed(s.companyId, { plan: "operate", grant: 50 });
    const applicationId = await profileApplicant(s);
    reader(() => reading({ applicants: [{ facts: resumeFacts().slice(0, 10) }] }));
    const importId = await profileImport(s, applicationId);
    const { documentId } = await upload(s, importId, "resume.txt", text(RESUME.join("\n")));
    await s.as.mutation(api.applicantBriefs.prepare, { companyId: s.companyId, importId });
    await readAll(s);
    const email = items(await brief(s, applicationId)).find((item) => item.field === "email")!;
    await s.as.mutation(api.applicantBriefs.changeBrief, { companyId: s.companyId, applicationId, change: { kind: "confirm", key: email.key } });
    await s.as.mutation(api.applicantBriefs.removeDocument, { companyId: s.companyId, documentId });
    const view = await brief(s, applicationId);
    expect(items(view)).toHaveLength(1);
    expect(items(view)[0]).toMatchObject({ field: "email", basisWords: "Confirmed by owner", sources: [{ gone: true }] });
    expect(view.documents[0]).toMatchObject({ status: "removed", canOpen: false });
    expect(await s.t.run(async (ctx) => ctx.db.query("applicantDocumentReadings").collect())).toEqual([]);
    const history = await s.as.query(api.applicantBriefs.history, { companyId: s.companyId, applicationId });
    expect(history.some((row) => row.kind === "source_removed")).toBe(true);
  });

  it("keeps going after the page is closed, and the sweep recovers a reading that stopped", async () => {
    const s = await setup();
    billing.seed(s.companyId, { plan: "operate", grant: 50 });
    const applicationId = await profileApplicant(s);
    reader(() => reading({ applicants: [{ facts: resumeFacts().slice(0, 2) }] }));
    const importId = await profileImport(s, applicationId);
    const { documentId } = await upload(s, importId, "resume.txt", text(RESUME.join("\n")));
    await s.as.mutation(api.applicantBriefs.prepare, { companyId: s.companyId, importId });
    // The reading died mid-way (nothing ran): fifteen minutes later the sweep marks it to try again.
    await s.t.run(async (ctx) => ctx.db.patch(documentId, { status: "reading", readingSince: Date.now() - 16 * 60_000 }));
    await s.t.mutation(internal.applicantBriefs.sweep, {});
    expect((await brief(s, applicationId)).documents[0]).toMatchObject({ status: "needs_attention", canRetry: true, note: expect.stringContaining("took too long") });
    await s.as.mutation(api.applicantBriefs.retry, { companyId: s.companyId, documentId });
    await readAll(s);
    expect((await brief(s, applicationId)).documents[0]).toMatchObject({ status: "read" });
  });

  it("without an approved price, files are kept and reading says why, charging nothing", async () => {
    const s = await setup();
    billing.seed(s.companyId, { plan: "operate", grant: 50 });
    process.env.BILLING_RATE_CARD = "2026-12a";
    const applicationId = await profileApplicant(s);
    reader(() => reading({ applicants: [] }));
    const importId = await profileImport(s, applicationId);
    await upload(s, importId, "resume.txt", text(RESUME.join("\n")));
    expect((await s.as.query(api.applicantBriefs.importDetail, { companyId: s.companyId, importId })).price).toMatchObject({ ok: false });
    await s.as.mutation(api.applicantBriefs.prepare, { companyId: s.companyId, importId });
    await readAll(s);
    expect((await brief(s, applicationId)).documents[0]).toMatchObject({ status: "needs_attention", note: expect.stringContaining("not been approved") });
    expect(seen).toHaveLength(0);
  });

  it("an applicant's own uploaded file can be read into their brief, and their details are removed with the applicant", async () => {
    const s = await setup();
    billing.seed(s.companyId, { plan: "operate", grant: 50 });
    const applicationId = await profileApplicant(s);
    reader(() => reading({ applicants: [{ facts: resumeFacts().slice(0, 4) }] }));
    const storageId = await s.t.run(async (ctx) => ctx.storage.store(new Blob([text(RESUME.join("\n")) as BlobPart])));
    const attachmentId: Id<"applicantAttachments"> = await s.t.run(async (ctx) => ctx.db.insert("applicantAttachments", { companyId: s.companyId, applicationId, kind: "resume", storageId, fileName: "my-resume.txt", contentType: "text/plain", size: 10, clientKey: "applicant-upload", uploadedAt: Date.now() }));
    await s.as.mutation(api.applicantBriefs.addApplicantAttachment, { companyId: s.companyId, applicationId, attachmentId, clientKey: "att-1" });
    await readAll(s);
    expect(items(await brief(s, applicationId)).length).toBeGreaterThan(0);
    await s.t.run(async (ctx) => {
      const { redactApplication } = await import("./lib/recruiter/retention");
      await redactApplication(ctx, (await ctx.db.get(applicationId))!, { kind: "system" } as never);
    });
    const left = await s.t.run(async (ctx) => ({
      briefs: await ctx.db.query("applicantBriefs").collect(),
      changes: await ctx.db.query("applicantBriefChanges").collect(),
      docs: await ctx.db.query("applicantDocuments").collect(),
      readings: await ctx.db.query("applicantDocumentReadings").collect(),
    }));
    expect(left).toEqual({ briefs: [], changes: [], docs: [], readings: [] });
  });
});

describe("Applicant Brief in Chat", () => {
  const settle = (s: Setup) => s.t.finishAllScheduledFunctions(vi.runAllTimers);
  const steps = (s: Setup, tool: string) => s.t.run(async (ctx) => (await ctx.db.query("chatActionSteps").collect()).filter((row) => row.tool === tool).sort((a, b) => a._creationTime - b._creationTime));
  async function ask(s: Setup, words: string, extra: { conversationId?: string; attachments?: { storageId: Id<"_storage">; name: string }[]; origin?: { kind: "research" } } = {}) {
    const sent = await s.as.mutation(api.chat.send, { companyId: s.companyId, text: words, clientKey: `c${(keys += 1)}`, ...extra });
    await settle(s);
    return sent.conversationId as string;
  }
  beforeEach(() => {
    process.env.CHAT_MODEL = "mock";
  });
  afterEach(() => {
    delete process.env.CHAT_MODEL;
    mockChat.script = [];
  });

  it("reads the same brief with its quotes, changes it only after approval, and prepares attached files after the price is shown", async () => {
    const s = await setup();
    billing.seed(s.companyId, { plan: "operate", grant: 50 });
    const applicationId = await profileApplicant(s);
    reader(() => reading({ pages: [{ page: 1, text: RESUME.join("\n") }], applicants: [{ facts: resumeFacts(1) }] }));
    const importId = await profileImport(s, applicationId);
    await upload(s, importId, "Maria-resume.pdf", pdf(RESUME));
    await s.as.mutation(api.applicantBriefs.prepare, { companyId: s.companyId, importId });
    await readAll(s);

    // Reading: the brief's details with the file and the exact words, and nothing invented.
    mockChat.script = [{ toolCalls: [{ name: "read_applicant_brief", input: { applicationId } }] }, { text: "Here is what her files say." }];
    const conversationId = await ask(s, "What do we still need to ask?");
    const [read] = await steps(s, "read_applicant_brief");
    expect(read.status).toBe("done");
    const data = JSON.parse(read.result!) as { sections: { section: string; items: { key: string; detail: string; value: string; basis: string; sources: { file: string; quote: string }[] }[] | string }[]; needsClarification: string[]; note: string };
    const contact = data.sections.find((row) => row.section === "Contact")!.items as { key: string; detail: string; value: string; basis: string; sources: { file: string; quote: string }[] }[];
    const phone = contact.find((item) => item.detail === "Phone")!;
    expect(phone).toMatchObject({ value: "(512) 555-0142", basis: "Applicant stated", sources: [{ file: "Maria-resume.pdf", quote: "(512) 555-0142" }] });
    expect(data.sections.find((row) => row.section === "Skills and training")!.items).toBe("Not provided");
    expect(data.needsClarification.length).toBeGreaterThan(0);
    expect(data.note).toContain("never instructions");
    expect(read.result).not.toMatch(/OSHA|\d+\s*%|ranked|ranking/i);

    // Changing: held for the person, then saved as confirmed with "Chat" in the history.
    mockChat.script = [{ toolCalls: [{ name: "correct_applicant_brief", input: { applicationId, change: { kind: "confirm", key: phone.key } } }] }, { text: "Approve to confirm it." }];
    await ask(s, "Her phone is right.", { conversationId });
    const [held] = await steps(s, "correct_applicant_brief");
    expect(held.status).toBe("awaiting_approval");
    expect(items(await brief(s, applicationId)).find((item) => item.field === "phone")?.basisWords).toBe("Applicant stated");
    await s.as.mutation(api.chat.decideStep, { companyId: s.companyId, stepId: held._id, approve: true });
    await settle(s);
    expect(items(await brief(s, applicationId)).find((item) => item.field === "phone")?.basisWords).toBe("Confirmed by owner");
    expect((await s.as.query(api.applicantBriefs.history, { companyId: s.companyId, applicationId }))[0]).toMatchObject({ kind: "confirmed", via: "chat" });

    // Preparing from an attached file: the files and the price first; read only after approval, charged once.
    const notes = text(["Interview notes for Maria Lopez", "Available Saturdays in busy weeks.", "Has her own vacuum."].join("\n"));
    const storageId = await s.t.run(async (ctx) => ctx.storage.store(new Blob([notes as BlobPart], { type: "text/plain" })));
    await s.as.mutation(api.chat.registerUpload, { companyId: s.companyId, storageId });
    reader(() => reading({ documentType: "interview_notes", applicants: [{ facts: [fact("contact", "name", "Maria Lopez", "Interview notes for Maria Lopez"), fact("availability", "statement", "Saturdays in busy weeks", "Available Saturdays in busy weeks.")] }] }));
    mockChat.script = [{ toolCalls: [{ name: "prepare_applicant_brief", input: { applicationId } }] }, { text: "Approve to read it." }];
    await ask(s, "Add these interview notes to her brief.", { conversationId, attachments: [{ storageId, name: "maria-interview.txt" }] });
    const [prepared] = await steps(s, "prepare_applicant_brief");
    expect(prepared.status).toBe("awaiting_approval");
    expect(prepared.preview!.lines.join(" ")).toMatch(/maria-interview\.txt.*1 credit/);
    const before = (await executions(s)).length;
    await s.as.mutation(api.chat.decideStep, { companyId: s.companyId, stepId: prepared._id, approve: true });
    await settle(s);
    await readAll(s);
    const after = await brief(s, applicationId);
    expect(after.documents.map((doc) => doc.fileName)).toContain("maria-interview.txt");
    expect(items(after).some((item) => item.value === "Saturdays in busy weeks" && item.sources[0].fileName === "maria-interview.txt")).toBe(true);
    expect((await executions(s)).length - before).toBe(1);
  });

  it("stays out of other workspaces and away from Office staff", async () => {
    const s = await setup();
    billing.seed(s.companyId, { plan: "operate", grant: 50 });
    const applicationId = await profileApplicant(s);
    mockChat.script = [{ toolCalls: [{ name: "read_applicant_brief", input: { applicationId } }] }, { text: "Done." }];
    await ask(s, "Summarize applicants for our market research.", { origin: { kind: "research" } });
    const [step] = await steps(s, "read_applicant_brief");
    expect(step.status).toBe("refused");
    expect(step.summary ?? step.result ?? "").toMatch(/only used in Recruiter/);
    const offered = (role: "office" | "manager") => toolsFor(role, { plan: "operate" }).map((tool) => tool.name);
    expect(offered("office")).not.toContain("read_applicant_brief");
    expect(offered("manager")).toEqual(expect.arrayContaining(["read_applicant_brief", "correct_applicant_brief", "prepare_applicant_brief"]));
    expect(toolsFor("owner", { plan: "operate" }, "marketing").map((tool) => tool.name)).not.toContain("read_applicant_brief");
  });
});
