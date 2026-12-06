/**
 * Recruiter: one applicant from Juniper's careers page to an accepted offer and onboarding
 * (docs/presenter/scenarios-recruiter-marketing.md). A new applicant applies on the public application page and
 * submits the form; Recruiter screens it against the role's published criteria; the Owner (the presenter) decides
 * to interview; Recruiter emails the open times and the applicant picks one from her link; after the interview the
 * Owner records how it went, decides to offer, drafts the offer from the pay already approved for the role and
 * approves sending it in Approvals; the applicant accepts from the emailed offer page; Recruiter hands her to
 * onboarding. Every answer of the applicant goes through her own link pages (api.applyPublic, api.applicantPages),
 * with the token the simulated email carried. Every decision is the presenter's, in the product.
 *
 * The seed puts Juniper's twelve applicants (dataset.ts APPLICANTS) where the dataset says they are, through the
 * same doors: the careers page, the form, the Owner's decisions, the interviewer's notes, an offer the Owner
 * approved in the queue, the applicant's own acceptance. Only an interview that already took place has no door
 * (a time can be booked only in the future); convex/presenterRecruiter.ts interviewHeld writes it as booking does.
 */
import { api, internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import { APPLICANTS, CLEANERS, COMPANY, exampleEmail, fictionalPhone } from "../dataset";
import type { Kit, Scenario } from "../kit";

const ROLE_TITLE = "House Cleaner";
const COVERAGE = ["78701", "78702", "78703", "78704", "78705", "78745", "78746"];
const ROLE = {
  title: ROLE_TITLE,
  responsibilities: "Clean Juniper's client homes and short-term rentals to our checklist, alone or with one other cleaner. Report anything that needs attention through your job link.",
  location: COMPANY.location,
  coverageAreas: COVERAGE,
  requiredAvailability: "At least three weekdays, and some Saturdays in busy weeks.",
  engagement: "contractor" as const,
  openings: 2,
  questions: [{ key: "own_supplies", label: "Do you have your own cleaning supplies?", kind: "yes_no" as const, required: true }],
  criteria: [
    { key: "experience", label: "At least one year of paid cleaning experience", field: "experienceYears", test: { kind: "at_least" as const, value: 1 }, fixed: true },
    { key: "saturdays", label: "Can work some Saturdays", field: "availableDays", test: { kind: "includes_any" as const, values: ["Saturday"] }, fixed: false },
    { key: "supplies", label: "Has their own cleaning supplies", field: "q.own_supplies", test: { kind: "is_true" as const }, fixed: false },
  ],
  interviewProcess: "A 30-minute call with the Owner, then a paid shadow shift with Rosa.",
};
/** The pay Juniper's Owner approved for the role: a contractor's share of each job, like its current cleaners. */
const PAY = { kind: "share" as const, shareBps: 4800 };
/** The Owner lets Recruiter coordinate interviews and remind by itself. An offer always needs the Owner's approval (its ceiling is Propose). */
const RECRUITER_ACTIONS = ["recruiter.run_interview", "recruiter.interview_reminder", "recruiter.onboarding_reminder"] as const;

/** New applicants for the live scenario, one per start, so starting again never meets an application already open. */
const NEWCOMERS = [
  { name: "Camila Reyes", n: 13, years: 3, summary: "Three years cleaning homes in South Austin, and a year of rental turnovers." },
  { name: "Owen Fletcher", n: 14, years: 2, summary: "Two years with a home cleaning company in Round Rock." },
  { name: "Nia Robinson", n: 15, years: 4, summary: "Four years of residential and move-out cleaning." },
  { name: "Mateo Garza", n: 16, years: 2, summary: "Two years cleaning offices and homes." },
  { name: "Ingrid Solberg", n: 17, years: 5, summary: "Five years of deep cleans for a property manager." },
  { name: "Samuel Osei", n: 18, years: 3, summary: "Three years cleaning homes; reliable car." },
  { name: "Lucia Ferreira", n: 19, years: 2, summary: "Two years of rental turnovers near downtown." },
  { name: "Ruth Adeyemi", n: 20, years: 6, summary: "Six years of residential cleaning, references available." },
  { name: "Tomas Lindgren", n: 21, years: 2, summary: "Two years with a cleaning crew in Pflugerville." },
  { name: "Aisha Karimi", n: 22, years: 3, summary: "Three years of homes and small offices." },
] as const;

type Person = { name: string; email: string; phone: string };

// ── The role, the careers page and the interview times ───────────────────────────────────────────

async function ownerMember(kit: Kit): Promise<Id<"members">> {
  const members = await kit.ctx.runQuery(api.members.list, { companyId: kit.companyId });
  const owner = members.find((row) => row.role === "owner" && row.status === "active");
  if (!owner) throw new Error("The demo company has no Owner. Reset the demo.");
  return owner.id as Id<"members">;
}

/** Juniper's open House Cleaner role, with pay the Owner approved and its public application page on. */
async function ensureRole(kit: Kit): Promise<{ needId: Id<"hiringNeeds">; slug: string }> {
  const { ctx, companyId } = kit;
  const roles = await ctx.runQuery(api.hiringNeeds.list, { companyId, status: "open" });
  const role = roles.find((row) => row.title === ROLE_TITLE) ?? null;
  const needId = role ? role._id : await ctx.runMutation(api.hiringNeeds.create, { companyId, ...ROLE });
  if (!role?.compensation) await ctx.runMutation(api.hiringNeeds.setCompensation, { companyId, needId, pay: PAY, note: "Same share as Juniper's current contractors." });
  if (!role?.publicApply || !role.slug) {
    const { slug } = await ctx.runMutation(api.hiringNeeds.setPublicApply, { companyId, needId, publicApply: true });
    return { needId, slug };
  }
  return { needId, slug: role.slug };
}

/**
 * The company's public address (the booking settings' handle), which the careers page lives under. Given one, as the
 * Owner would in Booking rules, only when it has none; whatever else the rules say is kept as it is.
 */
/** A short, stable mark for one run: FNV-1a of the text, in base 36. */
function runMark(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(36).padStart(7, "0");
}

async function ensureHandle(kit: Kit): Promise<string> {
  const { ctx, companyId } = kit;
  const rules = await ctx.runQuery(api.bookingExperiences.rules, { companyId });
  if (rules.handle) return rules.handle;
  // Booking addresses are unique across every company, and each reset makes a new company while earlier ones
  // still exist (two presenters may also run at once): the address carries this run's own mark.
  const handle = `juniper-${runMark(`${companyId}:${kit.runId}`)}`;
  const { logoUrl: _logo, ...profile } = rules.profile;
  void _logo;
  await ctx.runMutation(api.bookingExperiences.saveRules, { companyId, expectedRevision: rules.revision, handle, profile, scheduling: rules.scheduling, paymentPolicies: rules.paymentPolicies, agreements: rules.agreements });
  return handle;
}

/**
 * Recruiter's Playbook for the demo: emails may go at any hour of any day (a live demonstration cannot wait for
 * Monday at 9:00), and Recruiter may coordinate interviews and remind by itself. The company's own quiet hours
 * (9 PM to 8 AM) still hold recruiting email, as they would for any company.
 */
async function ensurePlaybook(kit: Kit) {
  await kit.ctx.runMutation(api.recruiter.updatePlaybook, { companyId: kit.companyId, settings: { sendFromMinute: 0, sendUntilMinute: 1440, sendDays: [0, 1, 2, 3, 4, 5, 6], fromName: "Juniper Cleaning Hiring", replyTo: "hiring@juniper-cleaning.example.com" } });
  for (const action of RECRUITER_ACTIONS) await kit.ctx.runMutation(api.permissions.set, { companyId: kit.companyId, action, level: "execute" });
}

/** The Owner's open interview times: the next weekday (Monday to Saturday), 9:00 to 17:00, in half-hour interviews. */
async function ensureInterviewTimes(kit: Kit, interviewerId: Id<"members">): Promise<number> {
  const day = new Date(kit.at(1, 12 * 60)).getUTCDay() === 0 ? 2 : 1;
  const created = await kit.ctx.runMutation(api.interviews.addSlots, { companyId: kit.companyId, interviewerId, startsAt: kit.at(day, 9 * 60), endsAt: kit.at(day, 17 * 60) });
  return created.length;
}

// ── The applicant's side: the careers page and her own links ─────────────────────────────────────

function answersFor(person: Person, input: { years: number; summary: string; days: string[]; zip: string; supplies?: boolean }) {
  return {
    fullName: person.name,
    email: person.email,
    phone: person.phone.slice(2),
    city: "Austin",
    address: ["", "Austin", "TX", input.zip],
    experienceYears: input.years,
    experienceSummary: input.summary,
    availableDays: input.days,
    hoursPerWeek: 25,
    serviceAreas: [input.zip],
    over18: true,
    workAuthorized: true,
    "q.own_supplies": input.supplies ?? true,
  };
}

function tokenIn(url: string, purpose: "apply" | "interview" | "hiring-offer"): string {
  const found = url.match(new RegExp(`/c/${purpose}/([A-Za-z0-9_.-]+)`));
  if (!found) throw new Error(`No ${purpose} link in ${url}`);
  return found[1].replace(/\.+$/, "");
}

/**
 * The applicant starts an application on Juniper's careers page (/apply/<handle>/<role>), as the Selestial web
 * server passes it on with its PUBLIC_FORM_SECRET, and gets her own link to the form. Without that secret on the
 * demo backend there is no public page: the Owner sends her the role's application instead, and the link she was
 * sent is the one she opens.
 */
async function startApplication(kit: Kit, person: Person, place: { handle: string; slug: string; needId: Id<"hiringNeeds"> }): Promise<string> {
  const secret = process.env.PUBLIC_FORM_SECRET?.trim();
  if (secret) {
    const started = await kit.ctx.runMutation(api.applyPublic.start, { secret, handle: place.handle, slug: place.slug, name: person.name, email: person.email, website: "", visitorKey: `presenter-demo:${person.email}` });
    if ("token" in started && started.token) return started.token;
    throw new Error(`The careers page did not start ${person.name}'s application: ${"refused" in started ? started.refused : "checkEmail" in started ? started.checkEmail : "no answer"}`);
  }
  const [sent] = await kit.ctx.runMutation(api.applications.sendApplication, { companyId: kit.companyId, needId: place.needId, recipients: [{ email: person.email, name: person.name }] });
  if (sent?.outcome !== "sent") throw new Error(`The application could not be sent to ${person.name}: ${sent?.detail ?? "no answer"}`);
  return revealed(kit, person, "apply");
}

async function progressOf(kit: Kit, email: string) {
  return kit.ctx.runQuery(internal.presenterRecruiter.progress, { companyId: kit.companyId, email });
}

/** For the seed only: a live link of the applicant's, revealed to the Owner as Recruiter's applicant panel does. */
async function revealed(kit: Kit, person: Person, purpose: "apply" | "interview" | "hiring-offer"): Promise<string> {
  const progress = await progressOf(kit, person.email);
  if (!progress) throw new Error(`${person.name} has no application.`);
  const { url } = await kit.ctx.runMutation(api.applications.revealLink, { companyId: kit.companyId, applicationId: progress.applicationId, purpose });
  return tokenIn(url, purpose);
}

// ── The live scenario's records ──────────────────────────────────────────────────────────────────

function newcomer(kit: Kit): Person & { years: number; summary: string } {
  const raw = kit.refs.newcomer ? NEWCOMERS.find((row) => row.name === kit.refs.newcomer) : null;
  if (!raw) throw new Error("Start the scenario first.");
  return { name: raw.name, email: exampleEmail(raw.name), phone: fictionalPhone("254", raw.n), years: raw.years, summary: raw.summary };
}

async function progress(kit: Kit) {
  return progressOf(kit, newcomer(kit).email);
}

export const recruiterScenario: Scenario = {
  id: "recruiter",
  title: "Recruiter: from an application to a new hire in onboarding",
  summary: "An applicant applies on the careers page; Recruiter screens and schedules; the Owner interviews, approves the offer, and the new hire lands in onboarding.",
  agents: ["Recruiter"],
  seed: (kit) => seedApplicants(kit),
  setup: async (kit) => {
    await ensurePlaybook(kit);
    const { needId, slug } = await ensureRole(kit);
    const handle = await ensureHandle(kit);
    await ensureInterviewTimes(kit, await ownerMember(kit));
    const known = await kit.ctx.runQuery(internal.presenterRecruiter.knownApplicants, { companyId: kit.companyId, emails: NEWCOMERS.map((row) => exampleEmail(row.name)) });
    const next = NEWCOMERS.find((row) => !known.includes(exampleEmail(row.name)));
    if (!next) throw new Error("Every sample applicant has already applied in this run. Reset the demo to show the Recruiter scenario again.");
    kit.remember("newcomer", next.name);
    kit.remember("needId", needId);
    kit.remember("handle", handle);
    kit.remember("slug", slug);
    return `Juniper's House Cleaner role is open on its careers page (/apply/${handle}/${slug}) with the pay you approved (48% of each job) and interview times tomorrow. ${next.name} is about to apply.`;
  },
  steps: [
    {
      key: "applied",
      title: "A new applicant applies on the careers page",
      who: "external",
      explain: "Simulates the applicant opening Juniper's careers page, starting an application and submitting the form from her own link.",
      open: (refs) => (refs.handle && refs.slug ? `/apply/${refs.handle}/${refs.slug}` : null),
      run: async (kit) => {
        const person = newcomer(kit);
        const token = await startApplication(kit, person, { handle: kit.refs.handle, slug: kit.refs.slug, needId: kit.refs.needId as Id<"hiringNeeds"> });
        await kit.ctx.runMutation(api.applicantPages.submit, { token, answers: answersFor(person, { years: person.years, summary: person.summary, days: ["Tuesday", "Wednesday", "Thursday", "Saturday"], zip: "78704" }), attested: true });
        const found = await progress(kit);
        if (found) kit.remember("applicationId", found.applicationId);
        return `${person.name} applied on Juniper's careers page and submitted the form (simulated): ${person.years} years of experience, Tuesday to Thursday and Saturdays, her own supplies.`;
      },
    },
    {
      key: "screened",
      title: "Recruiter screens the application",
      who: "agent",
      explain: "Recruiter checks each answer against the role's published criteria, shows the evidence, gives no score, and asks the Owner to decide.",
      open: (refs) => (refs.applicationId ? `/app/agents/recruiter/applicants?open=${refs.applicationId}` : "/app/agents/recruiter/applicants"),
      done: async (kit) => {
        const found = await progress(kit);
        return Boolean(found?.screened && found.stage !== "application_submitted");
      },
    },
    {
      key: "interview",
      title: "You decide to interview her",
      who: "presenter",
      explain: "Open the applicant in Recruiter › Applicants, read the screening summary, and click Interview. Only a person decides this.",
      open: (refs) => (refs.applicationId ? `/app/agents/recruiter/applicants?open=${refs.applicationId}` : "/app/agents/recruiter/applicants"),
      done: async (kit) => Boolean((await progress(kit))?.decisions.includes("interview")),
    },
    {
      key: "times",
      title: "Recruiter emails her the open interview times",
      who: "agent",
      explain: "Recruiter emails the applicant a page of the Owner's open times to choose from. Nothing is confirmed until a time is really reserved.",
      open: () => "/app/agents/recruiter/interviews",
      done: async (kit) => (await kit.linkToken(newcomer(kit).email, "/c/interview/")) !== null,
    },
    {
      key: "booked",
      title: "She picks a time from her link",
      who: "external",
      explain: "Simulates the applicant opening the interview link in her email and choosing the first open time.",
      run: async (kit) => {
        const person = newcomer(kit);
        const token = await kit.linkToken(person.email, "/c/interview/");
        if (!token) throw new Error("The interview email has not gone out yet. Wait a moment, then advance again.");
        const page = await kit.ctx.runQuery(api.applicantPages.interview, { token });
        const slot = page.slots[0];
        if (!slot) throw new Error("There are no open interview times. Add times in Recruiter › Interviews, then advance again.");
        await kit.ctx.runMutation(api.applicantPages.pickTime, { token, slotId: slot.slotId });
        return `${person.name} chose ${slot.when} on her interview page (simulated).`;
      },
    },
    {
      key: "confirmed",
      title: "The interview is confirmed",
      who: "agent",
      explain: "The time is reserved for the interviewer; Recruiter emails her the confirmation and will send one reminder the day before.",
      open: () => "/app/agents/recruiter/interviews",
      done: async (kit) => {
        const status = (await progress(kit))?.interview?.status;
        return status === "confirmed" || status === "completed";
      },
    },
    {
      key: "offer",
      title: "After the interview, you decide to make an offer",
      who: "presenter",
      explain: "In Recruiter › Interviews, record how it went (attended, notes, Advance). Then on her application, click Make an offer.",
      open: () => "/app/agents/recruiter/interviews",
      done: async (kit) => Boolean((await progress(kit))?.decisions.includes("offer")),
    },
    {
      key: "drafted",
      title: "You draft the offer and ask for approval",
      who: "presenter",
      explain: "In Recruiter › Offers & Agreements, click Draft the offer: pay and worker type come from the role's approved terms. Add start conditions and expectations, save, then click Ask for approval to send.",
      open: () => "/app/agents/recruiter/offers-agreements",
      done: async (kit) => {
        const status = (await progress(kit))?.offer?.status;
        return status === "awaiting_approval" || status === "sent" || status === "accepted";
      },
    },
    {
      key: "approved",
      title: "You approve the offer",
      who: "presenter",
      explain: "Open Approvals, read exactly what will be sent and to whom, and click Approve. Nothing goes to the applicant until you do; no setting lets Recruiter send an offer by itself.",
      open: () => "/app/approvals",
      done: async (kit) => {
        const offer = (await progress(kit))?.offer;
        return Boolean(offer?.approvedByPerson && (offer.status === "sent" || offer.status === "accepted"));
      },
    },
    {
      key: "offer_sent",
      title: "Recruiter emails her the offer",
      who: "agent",
      explain: "One email with her own offer page, showing exactly the approved terms, where she can accept or decline.",
      open: () => "/app/agents/recruiter/offers-agreements",
      done: async (kit) => (await kit.linkToken(newcomer(kit).email, "/c/hiring-offer/")) !== null,
    },
    {
      key: "accepted",
      title: "She accepts from her offer page",
      who: "external",
      explain: "Simulates the applicant opening the offer link in her email and tapping Accept. Accepting is one fact: it signs nothing and makes nobody ready for work.",
      run: async (kit) => {
        const person = newcomer(kit);
        const token = await kit.linkToken(person.email, "/c/hiring-offer/");
        if (!token) throw new Error("The offer email has not gone out yet. Wait a moment, then advance again.");
        await kit.ctx.runMutation(api.applicantPages.acceptOffer, { token, onboardingEmailConsent: true });
        return `${person.name} accepted the offer on her offer page (simulated).`;
      },
    },
    {
      key: "onboarding",
      title: "Recruiter hands her to onboarding",
      who: "agent",
      explain: "Recruiter opens her onboarding: a worker record in Onboarding, the checklist (agreement, documents, training, equipment, payment) and her own onboarding link. Dispatch cannot offer her visits until you approve readiness.",
      open: () => "/app/agents/recruiter/onboarding-readiness",
      done: async (kit) => {
        const found = await progress(kit);
        return Boolean(found?.handoff && found.handoff.status !== "cancelled");
      },
    },
  ],
};

// ── The seed: Juniper's twelve applicants ────────────────────────────────────────────────────────

const DAYS_FOR: Record<string, string[]> = {
  "Luis Herrera": ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"],
  "Jordan Blake": ["Friday", "Saturday", "Sunday"],
};

/** What each seeded applicant answered, coherent with the note dataset.ts keeps for them. */
function seedAnswers(person: Person, index: number, note: string) {
  const years = /four years/i.test(note) ? 4 : /strong references|referral/i.test(note) ? 5 : 2 + (index % 3);
  return answersFor(person, { years, summary: note, days: DAYS_FOR[person.name] ?? ["Monday", "Wednesday", "Friday", "Saturday"], zip: COVERAGE[index % COVERAGE.length] });
}

async function seedApplicants(kit: Kit): Promise<Record<string, number>> {
  const { ctx, companyId } = kit;
  await ensurePlaybook(kit);
  const { needId, slug } = await ensureRole(kit);
  const handle = await ensureHandle(kit);
  const interviewerId = await ownerMember(kit);
  const times = await ensureInterviewTimes(kit, interviewerId);
  const place = { handle, slug, needId };
  const counts: Record<string, number> = { hiringRoles: 1, interviewTimes: times, applicants: 0, interviews: 0, offers: 0, onboarding: 0 };
  const rosa = CLEANERS[0].name.split(" ")[0];

  /** An interview that already took place, `daysAgo` days before the anchor day, and what the interviewer noted. */
  const heldInterview = async (person: Person, daysAgo: number, recommendation: "advance" | "hold", notes: string) => {
    const before = await progressOf(kit, person.email);
    if (!before?.interview) throw new Error(`${person.name} has no interview to hold.`);
    await ctx.runMutation(internal.presenterRecruiter.interviewHeld, { companyId, runId: kit.runId, interviewId: before.interview.interviewId, interviewerId, startsAt: kit.at(-daysAgo, 10 * 60), endsAt: kit.at(-daysAgo, 10 * 60 + 30) });
    await ctx.runMutation(api.interviews.feedback, { companyId, interviewId: before.interview.interviewId, attended: true, notes, recommendation });
    counts.interviews += 1;
  };
  const decide = async (person: Person, decision: "interview" | "offer") => {
    const found = await progressOf(kit, person.email);
    await ctx.runMutation(api.applications.decide, { companyId, applicationId: found!.applicationId, decision });
  };
  /** The offer, drafted from the role's approved pay and approved by the Owner in the queue before the demo began. */
  const offered = async (person: Person) => {
    const found = await progressOf(kit, person.email);
    const offerId = await ctx.runMutation(api.hiringOffers.draft, { companyId, applicationId: found!.applicationId, startConditions: `After onboarding is complete and one paid shadow shift with ${rosa}.`, expectations: "Three weekdays a week and some Saturdays; Juniper's checklist on every visit." });
    const approvalId = await ctx.runMutation(api.hiringOffers.requestSend, { companyId, offerId });
    const decided = await ctx.runMutation(api.approvals.decide, { companyId, approvalId, decision: "approved", note: "Approved before the demo began (demo history)." });
    if (decided.carriedOut && !decided.carriedOut.ok) throw new Error(`${person.name}'s offer was approved but not sent: ${decided.carriedOut.detail}`);
    counts.offers += 1;
  };

  for (const [index, row] of APPLICANTS.entries()) {
    const person: Person = { name: row.name, email: exampleEmail(row.name), phone: row.phone };
    counts.applicants += 1;
    if (row.stage === "invited") {
      // Referred by Rosa: the Owner sent her the application, which she has not opened yet.
      await ctx.runMutation(api.applications.sendApplication, { companyId, needId, recipients: [{ email: person.email, name: person.name }] });
      continue;
    }
    const token = await startApplication(kit, person, place);
    const answers = seedAnswers(person, index, row.note);
    if (row.stage === "application_started") {
      // She began on the careers page and saved part of the form.
      const { experienceSummary: _summary, availableDays: _days, hoursPerWeek: _hours, ...partial } = answers;
      void _summary;
      void _days;
      void _hours;
      await ctx.runMutation(api.applicantPages.saveDraft, { token, answers: partial });
      continue;
    }
    await ctx.runMutation(api.applicantPages.submit, { token, answers, attested: true });
    // Submitted applications are screened at once; "application_submitted" and "screening" both rest in screening.
    if (row.stage === "application_submitted" || row.stage === "screening") continue;
    if (row.stage === "closed") {
      // He told the Owner he took a full-time role elsewhere.
      const found = await progressOf(kit, person.email);
      await ctx.runMutation(api.applications.recordWithdrawal, { companyId, applicationId: found!.applicationId });
      continue;
    }
    await decide(person, "interview");
    if (row.stage === "interview" && /second interview/i.test(row.note)) {
      await heldInterview(person, 3, "hold", `Good first call. I'd like a second conversation with ${rosa} before deciding.`);
      await decide(person, "interview");
      continue;
    }
    if (row.stage === "interview") {
      // Her interview is booked: she chose a time from the link Recruiter emailed her.
      const found = await progressOf(kit, person.email);
      if (found?.interview?.status === "proposed") {
        const link = await revealed(kit, person, "interview");
        const page = await ctx.runQuery(api.applicantPages.interview, { token: link });
        if (page.slots[0]) await ctx.runMutation(api.applicantPages.pickTime, { token: link, slotId: page.slots[0].slotId });
      }
      const after = await progressOf(kit, person.email);
      if (after?.interview && after.interview.status === "awaiting_slots") {
        // While the demo is seeded its agents are paused, so Recruiter may not offer times: the Owner set the time
        // with her on the phone, Thursday at 10:00, as a person does in Interviews.
        await ctx.runMutation(api.interviews.schedule, { companyId, interviewId: after.interview.interviewId, interviewerId, startsAt: kit.at(2, 10 * 60), endsAt: kit.at(2, 10 * 60 + 30), how: "Phone call" });
      }
      counts.interviews += 1;
      continue;
    }
    await heldInterview(person, row.stage === "decision_pending" ? 1 : 6, "advance", row.stage === "decision_pending" ? "On time, knew the checklist, two strong references." : "Clear and careful. Ready for a shadow shift.");
    if (row.stage === "decision_pending") continue;
    await decide(person, "offer");
    await offered(person);
    if (row.stage === "offer_sent") continue;
    // She accepted from the offer page Recruiter emailed her, and is onboarding now.
    const offerToken = await revealed(kit, person, "hiring-offer");
    await ctx.runMutation(api.applicantPages.acceptOffer, { token: offerToken, onboardingEmailConsent: true });
    counts.onboarding += 1;
  }
  return counts;
}
