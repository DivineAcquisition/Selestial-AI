/**
 * The made-up day every option in the Live Jobs design review shows (./README.md). One dataset and one set of rules for
 * all three, in the exact shapes api.fieldOps.day and api.fieldOps.visit return, so the app's own components draw them.
 *
 * Every name, street, photo and time here is invented. Nothing is read from or sent to a real company.
 */
import type { FunctionReturnType } from "convex/server";

import type { api } from "../../../convex/_generated/api";
import type { Role } from "../../../src/components/app/company";

export type Day = FunctionReturnType<typeof api.fieldOps.day>;
export type Visit = Day["visits"][number];
export type VisitDetail = Omit<FunctionReturnType<typeof api.fieldOps.visit>, "row"> & { row: Visit };
export type Member = Visit["crew"][number];
type Activity = VisitDetail["activity"][number];
type Report = VisitDetail["progress"]["reports"][number];
type Item = VisitDetail["progress"]["checklist"][number];

export const TIMEZONE = "America/Chicago";
export const COMPANY = "Larkspur House Cleaning";
const MINUTE = 60_000;
/** Tuesday, January 12, 2027 on the company's clock (UTC-6). */
export const at = (hour: number, minute = 0, day = 12) => Date.UTC(2027, 0, day, hour + 6, minute);
/** The comparison starts at 10:12 AM. The simulated update happens at 10:24 AM. */
export const NOW = at(10, 12);
export const UPDATE_AT = at(10, 24);
export const DAY_FROM = at(0);
export const HERO = "job-okafor";

/** What the review changes while it runs. The same for every option. */
export type Scenario = { updated: boolean; acknowledged: boolean };
export const START: Scenario = { updated: false, acknowledged: false };

/** What happens next and what it depends on. Worked out from the visit's record and Dispatch's own steps, never a record itself. */
export type Step = { at: number | null; when: string | null; words: string; owner: string };

const id = <T,>(value: string) => value as T;
const texted = (purpose: string, sentAt: number, status = "delivered"): Member["messages"][number] => ({ messageId: id(`m-${purpose}-${sentAt}`), purpose: purpose as never, status: status as never, problem: null, attempts: 1, queuedAt: sentAt, sentAt, deliveredAt: status === "delivered" ? sentAt + 4_000 : null, failedAt: null });

function member(key: string, name: string, over: Partial<Member> = {}): Member {
  const accepted = at(14, 31, 11);
  return {
    assignmentId: id(`as-${key}`), cleanerId: id(`cl-${key}`), name, role: null, payCents: 9_600, checkedInAt: null, checkInHasPosition: null, late: null, contactStage: null, completion: null,
    arrival: "not_due", affectedLaterJobs: [], messages: [texted("offer", accepted - 16 * MINUTE), texted("assignment_confirmed", accepted)], phone: "+1 555 0100", hasPhone: true, noShowNotYet: null,
    acceptedAt: accepted, reconfirmed: null, departed: null, departureFlaggedAt: null, next: null, steps: null, ...over,
  } as Member;
}

type Seed = {
  key: string; customer: string; service: string; from: number; to: number; window?: number; street: string; property?: string; lat: number; lng: number; mapped?: boolean;
  required?: number; crew: Member[]; offers?: Visit["offers"]; place?: string[]; execution: Visit["field"]["dims"]["execution"]; quality?: Visit["field"]["dims"]["quality"]["state"]; checklist: [number, number];
  attention?: Visit["field"]["attention"]; next: Visit["field"]["next"]; reports?: Visit["openReports"]; submittedAt?: number; photos?: [number, number];
};

function visit(seed: Seed): Visit {
  const required = seed.required ?? Math.max(1, seed.crew.length);
  const open = Math.max(0, required - seed.crew.length);
  const offers = seed.offers ?? [];
  const stage = seed.execution === "completed" ? "completed" : seed.execution === "submitted" ? "submitted" : seed.execution === "in_progress" ? "in_progress" : open ? "unconfirmed" : "confirmed";
  const quality = seed.quality ?? "not_submitted";
  return {
    jobId: id(seed.key), customer: seed.customer, serviceType: seed.service, postalCode: "75999", city: "Fernhollow", status: seed.execution === "completed" ? "completed" : seed.execution === "scheduled" ? "scheduled" : "in_progress",
    startsAt: seed.from, endsAt: seed.to, arrivalEndsAt: seed.from + (seed.window ?? 30) * MINUTE, hardDeadlineAt: null, place: seed.place ?? [], requiredCrew: required, acceptedCrew: seed.crew.length, openPlaces: open, offersOut: offers.length,
    hasLead: seed.crew.some((row) => row.role === "lead"), group: seed.execution === "completed" ? "closed" : seed.execution === "submitted" ? "awaiting_completion_review" : seed.execution === "in_progress" ? "in_progress" : open ? "offers_out" : "fully_staffed",
    pendingApprovalIds: [], coverage: [], completionReportedAt: seed.submittedAt ?? null, task: null, crew: seed.crew, offers, ended: [], noShows: [], drops: [],
    checklist: { done: seed.checklist[0], skipped: 0, total: seed.checklist[1] }, photos: { before: seed.photos?.[0] ?? 0, after: seed.photos?.[1] ?? 0, requiredBefore: 0, requiredAfter: 0 }, openReports: seed.reports ?? [], cancelled: false,
    field: {
      propertyId: id(seed.property ?? `pr-${seed.key}`), street: seed.street, propertyLabel: null, point: seed.mapped === false ? null : { lat: seed.lat, lng: seed.lng, source: "census" },
      unmapped: seed.mapped === false ? { why: "address_incomplete", words: "The address has no ZIP code, so it can't be looked up." } : null, area: { id: "zip:75999", label: "ZIP 75999" }, coverageState: "anywhere",
      dims: { assignment: open ? (seed.crew.length ? "partially_accepted" : "offered") : "accepted", execution: seed.execution, quality: { state: quality, why: null, reviewId: null, round: 1, retryable: false }, payment: seed.execution === "completed" ? "unpaid" : "not_invoiced", cleanerPay: seed.execution === "completed" ? "unreviewed" : "not_calculated", customer: "no_feedback" },
      time: { checkoutMissing: false, correctionsPending: 0, sessionsOpen: seed.execution === "in_progress" ? seed.crew.filter((row) => row.checkedInAt).length : 0 },
      attention: seed.attention ?? [], next: seed.next, stage,
    },
  } as unknown as Visit;
}

const here = (time: number): Partial<Member> => ({ checkedInAt: time, checkInHasPosition: true, arrival: "checked_in" });
const done = (inAt: number, outAt: number): Partial<Member> => ({ ...here(inAt), completion: { submittedAt: outAt, incomplete: false } as Member["completion"] });

/** The day, as api.fieldOps.day would answer it at the scenario's time. */
export function visits(scenario: Scenario): Visit[] {
  const jordan = scenario.updated ? member("jordan", "Jordan Pike", { ...here(UPDATE_AT), late: { reportedAt: at(9, 49), etaAt: at(10, 25), reason: "Flat tire, back on the road" } as Member["late"] }) : member("jordan", "Jordan Pike", { arrival: "late_with_eta", late: { reportedAt: at(9, 49), etaAt: at(10, 25), reason: "Flat tire, back on the road" } as Member["late"], noShowNotYet: ["the arrival window ends at 10:30 AM"], next: { at: at(10, 40), key: "missing_check_in", words: "Dispatch asks where they are if there's no check-in" }, messages: [...member("jordan", "").messages, texted("reminder", at(8))] });
  return [
    visit({
      key: HERO, customer: "Maren Okafor", service: "Deep clean", from: at(10), to: at(13), street: "418 Juniper Ave", lat: 30.0068, lng: -97.0132, place: ["4 beds, 2 baths, 1 half bath", "2,380 sq ft", "2 floors", "Pets: one cat, stays upstairs"],
      crew: [member("tessa", "Tessa Lindqvist", { role: "lead", ...here(at(9, 58)), departed: { at: at(9, 34), via: "link" }, payCents: 11_400, messages: [...member("tessa", "").messages, texted("reminder", at(8))] }), jordan], execution: "in_progress", checklist: [3, 12], photos: [2, 0],
      next: { words: "Crew finishes and submits the visit.", owner: "cleaner" },
    }),
    visit({
      key: "job-brandt", customer: "Theo Brandt", service: "Move-out clean", from: at(13), to: at(17), street: "902 Cooper Mill Rd", lat: 30.0195, lng: -97.0405, place: ["3 beds, 2 baths", "1,640 sq ft"], required: 2, crew: [member("sol", "Sol Marchetti", { role: "lead" })],
      offers: [{ assignmentId: id("as-nia"), cleanerId: id("cl-nia"), name: "Nia Calder", role: "cleaner", kind: "initial", offeredAt: at(9, 55), respondBy: at(10, 40), payCents: 10_400, text: { status: "delivered", problem: null } }] as unknown as Visit["offers"],
      execution: "scheduled", checklist: [0, 14], attention: [{ code: "staffing", words: "1 place is not accepted yet, within a day of the visit." }], next: { words: "Waiting for the offered cleaner to answer.", owner: "dispatch" },
    }),
    visit({
      key: "job-halcyon", customer: "Halcyon Dental", service: "Office clean", from: at(8, 30), to: at(11, 30), street: "55 Lantern Sq, Suite 3", lat: 29.9945, lng: -97.0268, place: ["3,100 sq ft", "About 9 people on site"], crew: [member("remy", "Remy Oduya", { role: "lead", ...here(at(8, 27)) })], execution: "in_progress", checklist: [8, 11],
      reports: [{ reportId: id("rp-halcyon"), kind: "condition", text: "The back exam room is locked and nobody on site has the key.", status: scenario.acknowledged ? "acknowledged" : "awaiting_decision", assignmentId: id("as-remy"), category: "no_access", urgency: "soon", canContinue: true, owner: "dispatch", afterSubmission: false, createdAt: at(10, 3) }] as unknown as Visit["openReports"],
      attention: scenario.acknowledged ? [] : [{ code: "issue", words: "An issue from the crew is waiting for a response." }], next: scenario.acknowledged ? { words: "Crew finishes and submits the visit.", owner: "cleaner" } : { words: "Respond to the crew's issue.", owner: "dispatch" },
    }),
    visit({ key: "job-raman", customer: "Priya Raman", service: "Standard clean", from: at(9), to: at(11), street: "17 Quillback Ln", lat: 30.0142, lng: -96.9912, place: ["2 beds, 1 bath", "980 sq ft"], crew: [member("wes", "Wes Harlow", { role: "lead", ...here(at(8, 57)) })], execution: "in_progress", checklist: [7, 9], next: { words: "Crew finishes and submits the visit.", owner: "cleaner" } }),
    visit({ key: "job-ferreira", customer: "Walt Ferreira", service: "Standard clean", from: at(7, 30), to: at(9, 30), street: "230 Pemberton St", lat: 29.9869, lng: -97.0021, place: ["3 beds, 2 baths", "1,510 sq ft"], crew: [member("ivy", "Ivy Santoro", { role: "lead", ...done(at(7, 31), at(9, 41)) })], execution: "submitted", quality: "reviewing", submittedAt: at(9, 41), checklist: [9, 9], photos: [2, 2], next: { words: "Quality reviews the submission.", owner: "quality" } }),
    visit({ key: "job-birch-1", customer: "Birchline Rentals", service: "Unit turnover", from: at(11), to: at(13), window: 0, street: "77 Harbor Bend", property: "pr-birch", lat: 30.0009, lng: -96.9788, place: ["2 beds, 1 bath", "Checkout 10:30 AM, next check-in 4:00 PM"], crew: [member("noor", "Noor Beckett", { role: "lead" })], execution: "scheduled", checklist: [0, 10], next: { words: "Crew arrives in the window.", owner: "cleaner" } }),
    visit({ key: "job-birch-2", customer: "Birchline Rentals", service: "Common areas", from: at(14), to: at(15, 30), street: "77 Harbor Bend", property: "pr-birch", lat: 30.0009, lng: -96.9788, crew: [member("noor", "Noor Beckett", { role: "lead" })], execution: "scheduled", checklist: [0, 6], next: { words: "Crew arrives in the window.", owner: "cleaner" } }),
    visit({ key: "job-lin", customer: "Odette Lin", service: "Standard clean", from: at(15), to: at(17), street: "6 Tamarack Ct", mapped: false, lat: 0, lng: 0, place: ["3 beds, 2 baths"], crew: [member("wes", "Wes Harlow", { role: "lead" })], execution: "scheduled", checklist: [0, 9], next: { words: "Crew arrives in the window.", owner: "cleaner" } }),
    visit({ key: "job-castellano", customer: "June Castellano", service: "Standard clean", from: at(7), to: at(9), street: "1140 Alder Pl", lat: 29.9791, lng: -97.0362, place: ["2 beds, 2 baths", "1,220 sq ft"], crew: [member("sol", "Sol Marchetti", { role: "lead", ...done(at(6, 58), at(8, 52)) })], execution: "completed", quality: "complete", submittedAt: at(8, 52), checklist: [9, 9], photos: [2, 2], next: null }),
  ];
}

const FOCUS_ROOMS: [string, string[]][] = [
  ["Kitchen", ["Counters and backsplash", "Inside the microwave", "Cabinet fronts", "Inside the oven"]],
  ["Bathrooms", ["Shower glass and tile", "Behind the toilet", "Mirrors and fixtures", "Floors, edges first"]],
  ["Bedrooms and living", ["Baseboards", "Under the beds", "Ceiling fans"]],
  ["Before you leave", ["Lock the side door"]],
];

function tasksOf(row: Visit): Item[] {
  const lead = row.crew[0];
  const names = row.jobId === HERO ? FOCUS_ROOMS.flatMap(([room, labels]) => labels.map((label) => [room, label] as const)) : Array.from({ length: row.checklist.total }, (_, i) => [i < Math.ceil(row.checklist.total / 2) ? "Kitchen" : "Bathrooms and floors", ["Counters", "Sink and taps", "Appliance fronts", "Table and chairs", "Trash out", "Cabinet fronts", "Toilets", "Mirrors", "Shower", "Vacuum", "Mop", "Door handles", "Window sills", "Light switches"][i % 14]!] as const);
  const doneAt = row.jobId === HERO ? [at(10, 4), at(10, 7), at(10, 11)] : [];
  return names.map(([section, label], i) => {
    const complete = i < row.checklist.done;
    return { id: id(`${row.jobId}-t${i}`), section, areaKey: null, label, state: complete ? "done" : "pending", skipReason: null, requiresPhoto: row.jobId === HERO && label === "Inside the oven", by: complete ? (lead?.name.split(" ")[0] ?? null) : null, at: complete ? (doneAt[i] ?? Math.min(row.startsAt + (i + 1) * 11 * MINUTE, row.completionReportedAt ?? NOW)) : null } as Item;
  });
}

/** A drawn stand-in for a crew photo. No real home is shown. */
const picture = (label: string, wall: string, floor: string) =>
  `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240"><rect width="240" height="240" fill="${wall}"/><rect y="150" width="240" height="90" fill="${floor}"/><rect x="26" y="92" width="188" height="66" rx="6" fill="#fff" opacity=".85"/><rect x="42" y="104" width="46" height="42" rx="4" fill="${floor}"/><rect x="98" y="104" width="46" height="42" rx="4" fill="${floor}"/><rect x="154" y="104" width="46" height="42" rx="4" fill="${floor}"/><rect x="86" y="24" width="70" height="46" rx="5" fill="#fff" opacity=".7"/><text x="120" y="216" font-family="sans-serif" font-size="17" font-weight="600" text-anchor="middle" fill="#211a35">${label}</text></svg>`)}`;

let events = 0;
const event = (time: number, actor: string | "agent", type: string, text: string): Activity => ({ id: id(`ev-${(events += 1)}`), at: time, type, described: true, text, actor: actor === "agent" ? { kind: "agent", agent: "dispatch", label: "Dispatch" } : actor === "quality" ? { kind: "agent", agent: "quality", label: "Quality" } : { kind: actor.endsWith("(by link)") ? "system" : "member", agent: null, label: actor }, ref: null }) as unknown as Activity;

function activityOf(row: Visit, scenario: Scenario): Activity[] {
  const first = row.crew[0]?.name.split(" ")[0] ?? "";
  const out: Activity[] = [];
  out.push(event(at(14, 14, 11), "Rae Holloway", "job.created", `scheduled the ${row.serviceType.toLowerCase()} for ${row.customer}`));
  for (const m of row.crew) {
    const name = m.name.split(" ")[0]!;
    out.push(event(at(14, 15, 11), "agent", "assignment.offered", `offered the visit to ${name}`));
    out.push(event(at(name === "Jordan" ? 15 : 14, name === "Jordan" ? 2 : 31, 11), `${name} (by link)`, "assignment.accepted", "accepted the visit"));
  }
  if (row.jobId === HERO) {
    out.push(event(at(8), "agent", "message.sent", "texted both cleaners their reminder for 10:00 AM"));
    out.push(event(at(9, 49), "Jordan (by link)", "assignment.late", "reported running late, ETA 10:25 AM: “Flat tire, back on the road”"));
    out.push(event(at(9, 58), "Tessa (by link)", "assignment.checked_in", "checked in"));
    out.push(event(at(10, 1), "Tessa (by link)", "evidence.added", "added 2 before photos of the kitchen"));
    out.push(event(at(10, 11), "Tessa (by link)", "job.checklist_item_set", "marked 3 of 12 tasks done"));
    if (scenario.updated) out.push(event(UPDATE_AT, "Jordan (by link)", "assignment.checked_in", "checked in"));
  } else {
    for (const offer of row.offers) out.push(event(offer.offeredAt, "agent", "assignment.offered", `offered the open place to ${offer.name.split(" ")[0]}, answer by 10:40 AM`));
    for (const m of row.crew) if (m.checkedInAt) out.push(event(m.checkedInAt, `${m.name.split(" ")[0]} (by link)`, "assignment.checked_in", "checked in"));
    for (const r of row.openReports) out.push(event(r.createdAt, `${first} (by link)`, "job.report_added", `reported an issue: “${r.text}”`));
    if (scenario.acknowledged && row.jobId === "job-halcyon") out.push(event(NOW, "Rae Holloway", "job.report_decided", "acknowledged the crew's issue"));
    if (row.completionReportedAt) out.push(event(row.completionReportedAt, `${first} (by link)`, "job.completion_reported", "submitted the visit as done"));
    if (row.field.dims.quality.state === "reviewing") out.push(event(at(9, 42), "quality", "quality_review.started", "started reviewing the submission"));
    if (row.field.dims.execution === "completed") {
      out.push(event(at(8, 58), "quality", "quality_review.ready", "finished its review: everything asked for was there"));
      out.push(event(at(9, 6), "Rae Holloway", "job.completed", "closed the visit"));
    }
  }
  return out.sort((a, b) => b.at - a.at);
}

const SAID: Record<string, [string, string]> = {
  offer: ["Job offer", `${COMPANY}: job offer. Answer by 10:40 AM: [their link]`],
  assignment_confirmed: ["Assignment confirmed", `${COMPANY}: you're confirmed. Address, instructions, checklist and check-in are here: [their link]`],
  reminder: ["Job reminder", `${COMPANY} reminder: your job is today. Open it to check in when you arrive, or to tell us if you're running late: [their link]`],
};
/** What each cleaner was texted about the visit, in order. */
const saidOf = (row: Visit): VisitDetail["said"] =>
  row.crew.flatMap((m) => m.messages.map((text) => ({ id: text.messageId, to: "cleaner" as const, assignmentId: m.assignmentId, name: m.name, channel: "sms" as const, what: SAID[text.purpose]?.[0] ?? "Message", body: SAID[text.purpose]?.[1] ?? "", state: "delivered" as const, why: null, at: text.sentAt ?? text.queuedAt }))).sort((a, b) => a.at - b.at) as VisitDetail["said"];

/** One visit, as api.fieldOps.visit would answer it for this role. The same facts the server keeps from a role are kept here. */
export function detail(jobId: string, scenario: Scenario, role: Role): VisitDetail {
  const now = scenario.updated ? UPDATE_AT : NOW;
  const row = forRole(visits(scenario).find((v) => v.jobId === jobId) ?? visits(scenario)[0]!, role);
  const manager = role !== "office";
  const lead = row.crew[0]?.name.split(" ")[0] ?? "A cleaner";
  const photo = (n: number, kind: "before" | "after", label: string, wall: string, floor: string, time: number) => ({ id: id(`${row.jobId}-p${n}`), kind, url: picture(label, wall, floor), by: lead, itemId: null, areaKey: null, uploadedAt: time });
  const reports: Report[] = row.openReports.map((r) => ({ id: r.reportId, kind: r.kind, category: r.category, label: "Can't get into the property", text: r.text, urgency: r.urgency, canContinue: r.canContinue, owner: "Dispatch", status: r.status, statusWords: r.status === "acknowledged" ? "Seen by a person. That is not a resolution: follow the next steps until you hear more." : "Received. Dispatch owns the response; nobody has answered yet.", by: lead, taskId: null, afterSubmission: false, at: r.createdAt, decisionNote: null }) as unknown as Report);
  const minutes = (m: Member) => Math.round(((m.completion?.submittedAt ?? now) - m.checkedInAt!) / MINUTE);
  const reviewed = row.field.dims.quality.state === "complete";
  return {
    asOf: now,
    row,
    visit: {
      customer: row.customer, address: { line1: row.field.street ?? "", city: "Fernhollow", region: "TX", postalCode: row.field.point ? "75999" : "", country: "US", label: null }, mapSource: "census",
      instructions: manager && jobId === HERO ? "Start upstairs. The cat's room stays closed." : null,
      accessInstructions: manager && jobId === HERO ? "Lockbox on the side door. (In the app the code shows here, to Owners and Managers only.)" : null,
      customerAccess: null, parking: jobId === HERO ? "Driveway, left side" : null,
    },
    progress: {
      checklist: tasksOf(row), checklistVersion: { templateId: id("tpl"), version: 4 }, customized: null, timezone: TIMEZONE, areas: [],
      photos: row.photos.before ? [photo(1, "before", "Kitchen", "#d9e4ee", "#b7a58f", row.crew[0]!.checkedInAt! + 3 * MINUTE), photo(2, "before", "Oven", "#e6dfd2", "#8f9aa6", row.crew[0]!.checkedInAt! + 3 * MINUTE), ...(row.photos.after ? [photo(3, "after", "Kitchen", "#eef4f8", "#d8c9b0", row.completionReportedAt! - 5 * MINUTE), photo(4, "after", "Bath", "#e8f1ee", "#c8d3cf", row.completionReportedAt! - 4 * MINUTE)] : [])] : [],
      reports,
      time: manager ? row.crew.map((m) => ({ assignmentId: m.assignmentId, name: m.name, entries: m.checkedInAt ? [{ id: id(`te-${m.assignmentId}`), kind: "work", startedAt: m.checkedInAt, endedAt: m.completion?.submittedAt ?? null, flag: null, startVia: "link", endVia: m.completion ? "link" : null, hasStartPosition: true, hasEndPosition: false }] : [], workMinutes: m.checkedInAt ? minutes(m) : 0, breakMinutes: 0, netMinutes: m.checkedInAt ? minutes(m) : 0, sessions: m.checkedInAt ? 1 : 0, openWork: Boolean(m.checkedInAt && !m.completion), openBreak: false, complete: Boolean(m.completion), corrections: [] })) : null,
    },
    quality: {
      state: row.field.dims.quality,
      review: reviewed ? { id: id("qr-1"), round: 1, status: "ready", summary: "All 9 tasks were marked done and both after photos match the standard.", checked: ["9 checklist tasks", "2 after photos"], found: ["Nothing missing"], next: ["A person closed the visit at 9:06 AM."], recommendation: "approve", completeness: { met: 11, missing: 0, unverifiable: 0 }, standardAsOf: at(0), requirements: 11, decided: { outcome: "approved", at: at(9, 6) }, reopened: null, updatedAt: at(8, 58) } : null,
      requests: [], cases: [], paused: false,
    },
    activity: activityOf(row, scenario),
    said: saidOf(row),
    waiting: [],
    review: [],
    hold: null,
  } as unknown as VisitDetail;
}

/** What each role is given: phone numbers for Owners and Managers, pay amounts for the Owner (convex/dispatchViews.ts). */
function forRole(row: Visit, role: Role): Visit {
  const manager = role !== "office";
  return {
    ...row,
    crew: row.crew.map((m) => ({ ...m, phone: manager ? m.phone : null, payCents: role === "owner" ? m.payCents : null })),
    offers: row.offers.map((o) => ({ ...o, payCents: role === "owner" ? o.payCents : null })),
    field: { ...row.field, dims: { ...row.field.dims, payment: manager ? row.field.dims.payment : null, cleanerPay: manager ? row.field.dims.cleanerPay : null } },
  } as Visit;
}

export function day(scenario: Scenario, role: Role): Day {
  const all = visits(scenario).map((row) => forRole(row, role));
  const live = all.map((v) => v.field.dims);
  return {
    asOf: scenario.updated ? UPDATE_AT : NOW, timezone: TIMEZONE, visits: all,
    summary: { scheduled: all.length, awaitingConfirmation: all.filter((v) => v.openPlaces > 0).length, inProgress: live.filter((d) => d.execution === "in_progress").length, qualityPending: live.filter((d) => d.quality.state === "reviewing").length, needsAttention: all.filter((v) => v.field.attention.length).length, completed: live.filter((d) => d.execution === "completed").length },
    filters: { areas: [{ id: "zip:75999", label: "ZIP 75999", count: all.length }], teams: [], serviceTypes: [...new Set(all.map((v) => v.serviceType))].sort() },
    coverage: { method: "anywhere", radii: [], zips: [], zipCount: 0, excludedCount: 0, words: "No service area is set, so every address counts as covered." },
    dispatchPaused: false, qualityPaused: false, truncated: false, total: { total: all.length, atLeast: false },
  } as unknown as Day;
}

/** What is expected from here, with who does it. Dispatch's 10-minute check runs from the later of the window's end and the ETA. */
export function ahead(row: Visit, now: number): Step[] {
  const out: Step[] = [];
  const first = (m: { name: string }) => m.name.split(" ")[0]!;
  for (const offer of row.offers) out.push({ at: offer.respondBy, when: "Answer due", words: `${first(offer)}'s offer runs out. Dispatch asks the next cleaner.`, owner: "Dispatch" });
  for (const m of row.crew) {
    if (m.checkedInAt !== null || row.field.dims.execution === "completed") continue;
    const deadline = Math.max(row.arrivalEndsAt, m.late?.etaAt ?? 0);
    if (m.late && m.late.etaAt > now) out.push({ at: m.late.etaAt, when: "Their own ETA", words: `${first(m)} arrives`, owner: first(m) });
    else out.push({ at: row.startsAt, when: "Due", words: `${first(m)} checks in`, owner: first(m) });
    out.push({ at: deadline + 10 * MINUTE, when: "Only if there's no check-in", words: `Dispatch texts ${first(m)}`, owner: "Dispatch" });
  }
  const exec = row.field.dims.execution;
  if (exec === "scheduled" || exec === "in_progress") out.push({ at: row.endsAt, when: "Booked until", words: "The crew finishes and submits the visit", owner: "The crew" });
  if (exec !== "completed") out.push({ at: null, when: exec === "submitted" ? "Under way" : "After they submit", words: "Quality reviews the work", owner: "Quality" });
  if (exec === "submitted") out.push({ at: null, when: "After the review", words: "A person closes the visit", owner: "You" });
  return out.sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity));
}
