/**
 * Staff's side of the messages around a booked sales call (docs/sales/demo-follow-up.md): what is planned, what went, what
 * waits for a person, and every switch. Anything that can put words in front of someone is a deliberate press, checked
 * again when it would go (lib/demo/sequence/dispatch.ts).
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, type MutationCtx, type QueryCtx } from "./_generated/server";
import { staffMutation, staffQuery } from "./lib/builders";
import { cleanAnswer, TEAM_BANDS, type Answer } from "./lib/demo/answers";
import { chainTo, currentOf } from "./lib/demo/chain";
import { READER } from "./lib/demo/research/run";
import { demoFocusValidator } from "./lib/demo/schema";
import { basisOf, joinLink, maskEmail, maskLinks, maskPhone } from "./lib/demo/sequence/copy";
import { renderEmailStep, renderText, suppression, templateNote, textRoute } from "./lib/demo/sequence/dispatch";
import { bookingOf, chainFor, closeStep, closeTasks, consentOf, ensureStep, focusChanged, isOpen, knownFrom, makeChain, mayHaveGone, note, openDemoTask, planRecap, reopen, stepsOf, syncChain } from "./lib/demo/sequence/engine";
import { sequenceMetrics } from "./lib/demo/sequence/metrics";
import { eraseChain } from "./lib/demo/sequence/retention";
import { callNotesValidator, demoTopicValidator, ownerValidator } from "./lib/demo/sequence/schema";
import { allowlist, founderSender, hostEmail, isFounder, logisticsSender, notASalesCall, saveSettings, sendingAllowed, sequenceSettings, smsReadiness, testHandset, testInbox, type SequenceSettings } from "./lib/demo/sequence/settings";
import { DAY, lastUseful } from "./lib/demo/sequence/time";
import { userError } from "./lib/errors";
import { capabilitiesOf } from "./lib/support/catalog";
import { fetchPublicPage } from "./lib/web/fetchPublic";

type Chain = Doc<"demoChains">;
type Step = Doc<"demoSteps">;
const SAMPLE_KEY = "0".repeat(32);

// ── Seeing ───────────────────────────────────────────────────────────────────────────────────────

/** What stands between here and a real message, each item in words. */
async function readiness(ctx: QueryCtx | MutationCtx, settings: SequenceSettings) {
  const list = allowlist();
  const founder = founderSender(SAMPLE_KEY);
  const logistics = logisticsSender(SAMPLE_KEY);
  const items = [
    { id: "events", ok: list.eventTypes.length > 0 && list.organizers.length > 0, words: list.eventTypes.length && list.organizers.length ? `${list.eventTypes.length} sales call event and ${list.organizers.length} host listed on the server` : "List the sales call event and its host on the server (DEMO_CAL_EVENT_TYPE_IDS, DEMO_CAL_ORGANIZERS)" },
    { id: "webhook", ok: Boolean(process.env.CAL_WEBHOOK_SECRET?.trim()), words: process.env.CAL_WEBHOOK_SECRET?.trim() ? "Cal.com’s deliveries are signed and checked" : "Cal.com’s webhook secret isn’t set (CAL_WEBHOOK_SECRET)" },
    { id: "logistics", ok: logistics.ok, words: logistics.ok ? "Appointment emails have a sender and somewhere for replies to go" : logistics.words },
    { id: "founder", ok: founder.ok, words: founder.ok ? "Malik’s address is set, on a verified domain, and replies come back here" : founder.words },
    { id: "replies", ok: settings.repliesVerifiedAt !== undefined, words: settings.repliesVerifiedAt !== undefined ? "Someone saw a real reply to Malik arrive here" : "Reply to a test note and confirm it arrives here" },
    { id: "test_inbox", ok: testInbox() !== null, words: testInbox() ? `Test inbox: ${maskEmail(testInbox()!)}${testHandset() ? `, test mobile ${maskPhone(testHandset()!)}` : ""}` : "Set one internal test inbox (DEMO_SEQUENCE_TEST_INBOX)" },
    { id: "host_alerts", ok: hostEmail() !== null, words: hostEmail() ? "Malik is copied on every email and told when something waits" : "Nobody is copied, or told when something waits (DEMO_HOST_EMAIL)" },
    { id: "sending", ok: sendingAllowed(), words: sendingAllowed() ? "This deployment may send" : "This deployment may not send (DEMO_SEQUENCE_SENDING)" },
  ];
  return items;
}

export const overview = staffQuery({
  capability: "growth.read",
  args: {},
  handler: async (ctx) => {
    const settings = await sequenceSettings(ctx);
    const caps = capabilitiesOf(ctx.staff);
    const now = Date.now();
    const tasks = await ctx.db
      .query("demoTasks")
      .withIndex("by_done", (q) => q.eq("doneAt", undefined))
      .order("desc")
      .take(50);
    const open = [];
    for (const task of tasks) {
      const chain = task.chainId ? await ctx.db.get(task.chainId) : null;
      const booking = chain ? await bookingOf(ctx, chain) : null;
      open.push({ id: task._id, title: task.title, detail: task.detail ?? null, at: task.at, who: chain?.name ?? null, bookingId: booking?._id ?? null });
    }
    const waiting = [];
    const unresolved = await ctx.db
      .query("demoReplies")
      .withIndex("by_handled", (q) => q.eq("handledAt", undefined))
      .filter((q) => q.eq(q.field("kind"), "unresolved"))
      .order("desc")
      .take(20);
    for (const row of unresolved) {
      const candidates = [];
      for (const id of row.candidates ?? []) {
        const chain = await ctx.db.get(id);
        if (chain) candidates.push({ chainId: chain._id, who: chain.name ?? maskEmail(chain.email), startTime: chain.startTime, timeZone: chain.timeZone ?? null });
      }
      waiting.push({ id: row._id, from: maskPhone(row.from), body: row.body, at: row.at, candidates });
    }
    const { check, ...sms } = settings.sms;
    return {
      settings: { mode: settings.mode, audience: settings.audience, activatedAt: settings.activatedAt ?? null, owners: settings.owners, founder: settings.founder, prepReview: settings.prepReview, hiringVersion: settings.hiringVersion, timing: settings.timing, video: { url: settings.video.url ?? null, enabled: settings.video.enabled, checkedAt: settings.video.checkedAt ?? null, problem: settings.video.problem ?? null }, repliesVerifiedAt: settings.repliesVerifiedAt ?? null, research: settings.research, sms: { ...sms, checkedAt: check?.at ?? null } },
      readiness: await readiness(ctx, settings),
      texting: await smsReadiness(ctx, settings, now),
      metrics: await sequenceMetrics(ctx, now - 90 * DAY, now),
      tasks: open,
      unresolved: waiting,
      can: { edit: caps.has("growth.edit"), send: caps.has("growth.send"), senders: caps.has("growth.senders"), publish: caps.has("growth.publish") },
    };
  },
});

/** One step as staff see it: what it says now, or said, with links and destinations masked. */
async function stepView(ctx: QueryCtx, step: Step, chain: Chain, booking: Doc<"demoBookings">, settings: SequenceSettings, now: number) {
  const attempts = await ctx.db
    .query("demoAttempts")
    .withIndex("by_step", (q) => q.eq("stepId", step._id))
    .collect();
  const open = isOpen(step);
  let preview: { subject: string | null; text: string; html: string | null; editable: boolean } | null = null;
  let channelNote: string | null = null;
  if (open) {
    if (isFounder(step.kind)) {
      const known = knownFrom(booking);
      const words = step.draft && step.draft.basis === basisOf(known) ? { subject: step.draft.subject, body: step.draft.body } : templateNote(step, chain, known, settings);
      preview = words ? { subject: words.subject, text: words.body, html: null, editable: true } : null;
    } else {
      const text = step.channel === "sms" ? renderText(step, chain, booking, settings, now) : null;
      const email = step.channel === "sms" ? null : renderEmailStep(step, chain, booking, settings, now);
      preview = email ? { subject: email.subject, text: maskLinks(email.text), html: maskLinks(email.html), editable: false } : text ? { subject: null, text: maskLinks(text), html: null, editable: false } : null;
    }
    if (step.kind === "join" && settings.sms.join) {
      const route = await textRoute(ctx, step, chain, booking, settings, Math.max(now, step.dueAt));
      channelNote = "message" in route ? "Goes by text" : `Goes by email: ${route.why}`;
    }
  } else if (step.body) preview = { subject: step.subject ?? null, text: step.body, html: null, editable: false };
  return {
    id: step._id,
    kind: step.kind,
    sender: step.sender,
    channel: step.channel,
    state: step.state,
    dueAt: step.dueAt,
    sentAt: step.sentAt ?? null,
    deliveredAt: step.deliveredAt ?? null,
    reason: step.reason ?? channelNote,
    next: step.next ?? null,
    fallback: step.fallback === true,
    draft: step.draft ? { source: step.draft.source, approved: step.draft.approvedAt !== undefined, stands: step.draft.basis === basisOf(knownFrom(booking)) } : null,
    preview,
    attempts: attempts.map((row) => ({ number: row.number, channel: row.channel, to: row.destination, state: row.state, provider: row.provider ?? null, segments: row.segments ?? null, cost: row.providerCost ?? null, problem: row.problem ?? null, at: row.at, updatedAt: row.updatedAt })),
  };
}

const answerView = (answer: Answer | undefined) => (answer ? { value: answer.value, source: answer.source } : null);

export const detail = staffQuery({
  capability: "growth.read",
  args: { bookingId: v.id("demoBookings") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.bookingId);
    if (!row) return null;
    const booking = await currentOf(ctx, row);
    const settings = await sequenceSettings(ctx);
    const caps = capabilitiesOf(ctx.staff);
    const now = Date.now();
    const answers = { company: answerView(booking.prep?.company), teamSize: answerView(booking.prep?.teamSize), tools: answerView(booking.prep?.tools), interest: answerView(booking.prep?.interest), focus: booking.focus ?? null, focusSource: booking.focusSource ?? null, topic: booking.prep?.topic ?? null, conflicts: booking.prep?.conflicts ?? [] };
    const can = { edit: caps.has("growth.edit"), send: caps.has("growth.send") };
    const chain = await chainFor(ctx, booking);
    if (!chain) {
      const why = settings.mode === "off" ? "Demo follow-up is turned off." : notASalesCall(booking);
      const future = booking.status === "accepted" && (booking.startTime ?? 0) > now;
      return { bookingId: booking._id, answers, can, chain: null, canPrepare: can.send && future && !why, why: why ?? (future ? "Booked before follow-up was on. Nothing was sent, and nothing will be unless you prepare a note." : null) };
    }
    const steps = (await stepsOf(ctx, chain._id)).sort((a, b) => a.dueAt - b.dueAt || a._creationTime - b._creationTime);
    const views = [];
    for (const step of steps) views.push(await stepView(ctx, step, chain, booking, settings, now));
    const by = <T extends "demoReplies" | "demoResearch" | "demoAudit">(table: T) =>
      ctx.db
        .query(table)
        .withIndex("by_chain", (q) => q.eq("chainId", chain._id as never))
        .order("desc")
        .take(30) as unknown as Promise<Doc<T>[]>;
    // What became of a researched note nobody approved: read from the note itself, so it is right before and after it goes.
    const prep = steps.find((step) => step.kind === "prep");
    const awaiting = prep?.draft?.source !== "research" || prep.draft.approvedAt !== undefined ? null : isOpen(prep) ? "Not approved yet: without approval the booking-only note goes on time" : mayHaveGone(prep.state) ? "Nobody approved it in time, so the booking-only note went" : null;
    const consent = await ctx.db
      .query("demoSmsConsents")
      .withIndex("by_chain", (q) => q.eq("chainId", chain._id))
      .order("desc")
      .first();
    const blocked = { email: await suppression(ctx, chain.email, "email"), sms: consent ? await suppression(ctx, consent.phone, "sms") : null };
    return {
      bookingId: booking._id,
      answers,
      can,
      canPrepare: false,
      why: null,
      chain: {
        id: chain._id,
        state: chain.state,
        origin: chain.origin,
        test: chain.test,
        startTime: chain.startTime,
        timeZone: chain.timeZone ?? null,
        moves: Math.max(0, chain.occurrence - 1),
        email: maskEmail(chain.email),
        priorContact: chain.priorContact === true,
        paused: chain.founderPaused?.reason ?? null,
        hold: chain.hold?.reason ?? null,
        hasLink: joinLink(booking.meetingUrl) !== null,
        notes: chain.notes ?? null,
        steps: views,
        suppressed: { email: blocked.email ? { reason: blocked.email.reason, everything: blocked.email.hard } : null, sms: blocked.sms?.reason ?? null },
        consent: consent ? { phone: maskPhone(consent.phone), standing: (await consentOf(ctx, chain, booking)) !== null, source: consent.source, at: consent.at, wordingVersion: consent.wordingVersion, revokedWhy: consent.revokedWhy ?? null } : null,
        replies: (await by("demoReplies")).map((reply) => ({ id: reply._id, channel: reply.channel, kind: reply.kind, subject: reply.subject ?? null, body: reply.body, at: reply.at, handled: reply.handledAt !== undefined })),
        research: (await by("demoResearch")).map((item) => ({ id: item._id, state: item.state, company: item.company ?? null, domain: item.domain ?? null, evidence: item.evidence, candidates: item.candidates, facts: item.facts, observation: item.observation ?? null, relevance: item.relevance ?? null, unanswered: item.unanswered ?? null, scenario: item.scenario ?? null, fallback: item.fallback ?? (item.observation ? awaiting : null), automatic: item.automatic, searches: item.searches, pages: item.pages, at: item.at })),
        history: (await by("demoAudit")).map((item) => ({ id: item._id, words: item.words, at: item.at })),
      },
    };
  },
});

// ── One booking ──────────────────────────────────────────────────────────────────────────────────

async function chainOr(ctx: MutationCtx, id: Id<"demoChains">): Promise<Chain> {
  const chain = await ctx.db.get(id);
  if (!chain) throw userError("That booking’s follow-up is gone.");
  return chain;
}

async function openStep(ctx: MutationCtx, id: Id<"demoSteps">): Promise<{ step: Step; chain: Chain; booking: Doc<"demoBookings"> }> {
  const step = await ctx.db.get(id);
  const chain = step ? await ctx.db.get(step.chainId) : null;
  const booking = chain ? await bookingOf(ctx, chain) : null;
  if (!step || !chain || !booking) throw userError("That message is gone.");
  return { step, chain, booking };
}

/** Staff put an answer right. It outranks the prep page and the booking form, and unsent notes are written from it. */
export const correctAnswers = staffMutation({
  capability: "growth.edit",
  args: { bookingId: v.id("demoBookings"), company: v.optional(v.string()), teamSize: v.optional(v.string()), tools: v.optional(v.string()), focus: v.optional(demoFocusValidator), topic: v.optional(v.union(demoTopicValidator, v.null())), reason: v.string() },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.bookingId);
    if (!row) throw userError("That booking is gone.");
    const booking = await currentOf(ctx, row);
    const reason = args.reason.trim().slice(0, 200);
    if (reason.length < 5) throw userError("Say how you know, in a few words.");
    if (args.teamSize && !(TEAM_BANDS as readonly string[]).includes(args.teamSize)) throw userError("Pick a team size from the list.");
    const now = Date.now();
    const set = (value: string | undefined): Answer | undefined => {
      const clean = value === undefined ? "" : cleanAnswer(value);
      return clean ? { value: clean, source: "staff", at: now } : undefined;
    };
    const fields = { company: set(args.company), teamSize: set(args.teamSize), tools: set(args.tools) };
    const changed = (Object.keys(fields) as (keyof typeof fields)[]).filter((name) => fields[name] && fields[name]!.value !== booking.prep?.[name]?.value);
    const chain = await chainFor(ctx, booking);
    if (chain) await note(ctx, chain._id, "answer", `Staff corrected ${[...changed, ...(args.focus && args.focus !== booking.focus ? ["topic"] : [])].join(", ") || "nothing new"}. ${reason}`, ctx.staff._id);
    if (args.focus && args.focus !== booking.focus) await focusChanged(ctx, booking, args.focus, "staff", true, ctx.staff._id);
    await ctx.db.patch(booking._id, {
      prep: { ...booking.prep, ...Object.fromEntries(changed.map((name) => [name, fields[name]])), ...(args.focus || args.topic !== undefined ? { topic: args.topic ?? undefined } : {}), conflicts: undefined },
      ...(args.focus ? { focus: args.focus, focusSource: "staff" as const, focusAt: now } : {}),
      updatedAt: now,
    });
    if (chain) await closeTasks(ctx, chain._id, "answer:", ctx.staff._id);
    return null;
  },
});

/** Approving keeps exactly the words on screen: they go, or nothing does. */
export const approve = staffMutation({
  capability: "growth.send",
  args: { stepId: v.id("demoSteps"), subject: v.string(), body: v.string() },
  handler: async (ctx, args) => {
    const { step, chain, booking } = await openStep(ctx, args.stepId);
    if (!isFounder(step.kind)) throw userError("Appointment emails have fixed words.");
    if (!isOpen(step)) throw userError("This one has already been dealt with.");
    const now = Date.now();
    const settings = await sequenceSettings(ctx);
    if (chain.hold) throw userError(`${chain.hold.reason}. Settle that first.`);
    if (now > lastUseful(step.kind, { dueAt: Math.max(step.dueAt, now), start: chain.startTime, timing: settings.timing })) throw userError("It’s too close to the call for this note to be read.");
    const words = checkedWords(args);
    const known = knownFrom(booking);
    await ctx.db.patch(step._id, { draft: { ...words, source: "staff", basis: basisOf(known), at: now, by: ctx.staff._id, approvedAt: now, approvedBy: ctx.staff._id }, approvedAt: now, approvedBy: ctx.staff._id });
    await reopen(ctx, (await ctx.db.get(step._id))!, step.kind === "prep" ? Math.max(step.dueAt, now) : now);
    await closeTasks(ctx, chain._id, "draft:", ctx.staff._id);
    await note(ctx, chain._id, "approved", `Approved “${words.subject}”`, ctx.staff._id);
    return null;
  },
});

function checkedWords(args: { subject: string; body: string }): { subject: string; body: string } {
  if (/[\r\n]/.test(args.subject)) throw userError("The subject is one line.");
  const subject = args.subject.trim();
  const body = args.body.replace(/\r\n/g, "\n").trim();
  if (!subject || subject.length > 150) throw userError("Give it a subject of up to 150 characters.");
  if (body.length < 20 || body.length > 4000) throw userError("Write between 20 and 4,000 characters.");
  if (/\{\{|\}\}/.test(subject + body)) throw userError("Something in {{braces}} is still to be filled in.");
  if (/^\s*(re|fwd?):/i.test(subject)) throw userError("The subject can’t pretend to be a reply.");
  for (const url of body.match(/\bhttps?:\/\/\S+/gi) ?? []) if (!url.toLowerCase().startsWith("https://")) throw userError("Use https links only.");
  return { subject, body };
}

/** Keeps words without approving them. An unapproved first note still goes, as the standard version, at its time. */
export const saveDraft = staffMutation({
  capability: "growth.edit",
  args: { stepId: v.id("demoSteps"), subject: v.string(), body: v.string() },
  handler: async (ctx, args) => {
    const { step, chain, booking } = await openStep(ctx, args.stepId);
    if (!isFounder(step.kind) || !isOpen(step)) throw userError("This one can’t be edited any more.");
    await ctx.db.patch(step._id, { draft: { ...checkedWords(args), source: "staff", basis: basisOf(knownFrom(booking)), at: Date.now(), by: ctx.staff._id }, ...(step.kind === "prep" ? {} : { state: "review" as const, reason: "Waiting for approval" }), approvedAt: undefined, approvedBy: undefined, updatedAt: Date.now() });
    await note(ctx, chain._id, "draft", "Saved words for a note", ctx.staff._id);
    return null;
  },
});

export const skip = staffMutation({
  capability: "growth.edit",
  args: { stepId: v.id("demoSteps"), reason: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const { step, chain } = await openStep(ctx, args.stepId);
    if (!isOpen(step)) throw userError("This one has already been dealt with.");
    await closeStep(ctx, step, "skipped", args.reason?.trim() ? `Skipped by staff: ${args.reason.trim()}` : "Skipped by staff");
    await note(ctx, chain._id, "skipped", `Skipped the ${step.kind.replace(/_/g, " ")} message`, ctx.staff._id);
    return null;
  },
});

/** Only what is known not to have gone can be tried again. */
export const retry = staffMutation({
  capability: "growth.send",
  args: { stepId: v.id("demoSteps") },
  handler: async (ctx, args) => {
    const { step, chain } = await openStep(ctx, args.stepId);
    if (step.state === "unconfirmed" || step.state === "sending") throw userError("It may have arrived, so it isn’t sent again. Ask them, or reach them another way.");
    if (step.state !== "failed") throw userError("Only a message that failed can be tried again.");
    const now = Date.now();
    const settings = await sequenceSettings(ctx);
    if (now > lastUseful(step.kind, { dueAt: step.dueAt, start: chain.startTime, timing: settings.timing })) throw userError("Its time has passed, so it isn’t sent late.");
    await ctx.db.patch(step._id, { attempts: 0 });
    await reopen(ctx, (await ctx.db.get(step._id))!, now);
    await note(ctx, chain._id, "retried", `Tried the ${step.kind.replace(/_/g, " ")} message again`, ctx.staff._id);
    return null;
  },
});

export const setPaused = staffMutation({
  capability: "growth.edit",
  args: { chainId: v.id("demoChains"), paused: v.boolean() },
  handler: async (ctx, args) => {
    const chain = await chainOr(ctx, args.chainId);
    await ctx.db.patch(chain._id, { founderPaused: args.paused ? { at: Date.now(), reason: "Paused by staff", by: ctx.staff._id } : undefined, updatedAt: Date.now() });
    await note(ctx, chain._id, "paused", args.paused ? "Paused Malik’s notes" : "Malik’s notes may go again", ctx.staff._id);
    return null;
  },
});

/** The question about the time is settled and the appointment stands: reminders go again. */
export const releaseHold = staffMutation({
  capability: "growth.send",
  args: { chainId: v.id("demoChains") },
  handler: async (ctx, args) => {
    const chain = await chainOr(ctx, args.chainId);
    await ctx.db.patch(chain._id, { hold: undefined, updatedAt: Date.now() });
    await note(ctx, chain._id, "hold", "The appointment stands: reminders go again", ctx.staff._id);
    return null;
  },
});

/** What was agreed on the call, in the host's words. The recap is written from these and waits for approval. */
export const saveNotes = staffMutation({
  capability: "growth.edit",
  args: { chainId: v.id("demoChains"), notes: callNotesValidator },
  handler: async (ctx, args) => {
    const chain = await chainOr(ctx, args.chainId);
    if (chain.state !== "attended") throw userError("Record that the call happened first.");
    const text = (value: string | undefined, max = 600) => value?.replace(/\s+/g, " ").trim().slice(0, max) || undefined;
    const notes = { topic: text(args.notes.topic, 80) ?? "", process: text(args.notes.process) ?? "", obstacle: text(args.notes.obstacle) ?? "", recommendation: text(args.notes.recommendation) ?? "", nextStep: text(args.notes.nextStep), nextStepUrl: text(args.notes.nextStepUrl, 300), sharedItem: text(args.notes.sharedItem, 120), detail: text(args.notes.detail) };
    if (!notes.topic || !notes.process || !notes.obstacle || !notes.recommendation) throw userError("Fill in the topic, what they do now, what gets in the way and what you suggested.");
    if (notes.nextStepUrl && !/^https:\/\/[^\s<>"]+$/.test(notes.nextStepUrl)) throw userError("The next step’s link must start with https://");
    await ctx.db.patch(chain._id, { notes, notesAt: Date.now(), notesBy: ctx.staff._id, updatedAt: Date.now() });
    await note(ctx, chain._id, "notes", "Wrote down what was agreed", ctx.staff._id);
    await planRecap(ctx, (await ctx.db.get(chain._id))!, await sequenceSettings(ctx));
    return null;
  },
});

/**
 * "Prepare personal note", for someone who booked before this existed. Nothing is planned as sent: the note waits, is
 * read, and goes only when someone presses send.
 */
export const preparePersonalNote = staffMutation({
  capability: "growth.send",
  args: { bookingId: v.id("demoBookings") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.bookingId);
    if (!row) throw userError("That booking is gone.");
    const booking = await currentOf(ctx, row);
    const settings = await sequenceSettings(ctx);
    const now = Date.now();
    if (settings.mode === "off") throw userError("Demo follow-up is turned off.");
    const other = notASalesCall(booking);
    if (other) throw userError(`${other}.`);
    if (booking.status !== "accepted" || !booking.startTime || booking.startTime <= now) throw userError("Only a confirmed call that’s still ahead can have a prep note.");
    if (await chainFor(ctx, booking)) throw userError("This booking already has its follow-up.");
    if (booking.startTime - now < settings.timing.prepMinRemainingMinutes * 60_000) throw userError("The call is too close for a prep note to be read.");
    const chain = await makeChain(ctx, (await chainTo(ctx, booking))[0].uid, booking, "staff", null);
    if (!chain) throw userError("This booking has no email address to write to.");
    const blocked = await suppression(ctx, chain.email, "email");
    if (blocked) throw userError(`This person can’t be written to: ${blocked.reason}.`);
    await syncChain(ctx, chain, settings);
    const ready = (await ctx.db.get(chain._id))!;
    await ensureStep(ctx, ready, { kind: "prep", dueAt: now, review: ready.priorContact ? "They’ve heard from Malik, or had a call, before: check first" : "Read it, then send it" });
    await note(ctx, chain._id, "prepared", "Prepared a personal note for a booking made before follow-up was on", ctx.staff._id);
    return chain._id;
  },
});

export const finishTask = staffMutation({
  capability: "growth.edit",
  args: { taskId: v.id("demoTasks") },
  handler: async (ctx, args) => {
    const task = await ctx.db.get(args.taskId);
    if (task && task.doneAt === undefined) await ctx.db.patch(task._id, { doneAt: Date.now(), doneBy: ctx.staff._id });
    return null;
  },
});

/** A text that could have been about several bookings, or none: staff say which. */
export const assignReply = staffMutation({
  capability: "growth.edit",
  args: { replyId: v.id("demoReplies"), chainId: v.union(v.id("demoChains"), v.null()) },
  handler: async (ctx, args) => {
    const reply = await ctx.db.get(args.replyId);
    if (!reply || reply.kind !== "unresolved") throw userError("That message was already sorted.");
    if (args.chainId && !reply.candidates?.includes(args.chainId)) throw userError("Pick one of the bookings with this number.");
    await ctx.db.patch(reply._id, { ...(args.chainId ? { chainId: args.chainId } : {}), kind: "reply", handledAt: Date.now(), handledBy: ctx.staff._id });
    if (args.chainId) {
      await note(ctx, args.chainId, "reply", "A text was matched to this booking", ctx.staff._id);
      await openDemoTask(ctx, args.chainId, `reply:${args.chainId}:${reply.at}`, "They replied by text");
    }
    const task = await ctx.db
      .query("demoTasks")
      .withIndex("by_key", (q) => q.eq("key", `unresolved:${reply.providerKey}`))
      .first();
    if (task && task.doneAt === undefined) await ctx.db.patch(task._id, { doneAt: Date.now(), doneBy: ctx.staff._id });
    return null;
  },
});

export const handleReply = staffMutation({
  capability: "growth.edit",
  args: { replyId: v.id("demoReplies") },
  handler: async (ctx, args) => {
    const reply = await ctx.db.get(args.replyId);
    if (!reply || reply.handledAt !== undefined) return null;
    await ctx.db.patch(reply._id, { handledAt: Date.now(), handledBy: ctx.staff._id });
    if (reply.chainId) await closeTasks(ctx, reply.chainId, `reply:${reply.chainId}:${reply.at}`, ctx.staff._id);
    return null;
  },
});

/** Everything kept about one booking's messages, deleted now. The appointment stays; opt-outs stay. */
export const erase = staffMutation({
  capability: "records.destroy",
  verification: "recent",
  args: { chainId: v.id("demoChains") },
  handler: async (ctx, args) => {
    const chain = await ctx.db.get(args.chainId);
    if (!chain) return null;
    await eraseChain(ctx, chain);
    await note(ctx, null, "erased", "One booking’s messages, replies, research and permission record were deleted", ctx.staff._id);
    return null;
  },
});

// ── The switches ─────────────────────────────────────────────────────────────────────────────────

/** Real people can be written to: live, everyone, and this deployment allowed. */
const reachesPeople = (settings: Pick<SequenceSettings, "mode" | "audience">) => settings.mode === "live" && settings.audience === "everyone";

export const setMode = staffMutation({
  capability: "growth.publish",
  args: { mode: v.union(v.literal("off"), v.literal("dry_run"), v.literal("live")), audience: v.union(v.literal("test"), v.literal("everyone")) },
  handler: async (ctx, args) => {
    const settings = await sequenceSettings(ctx);
    if (args.mode !== "off") {
      const items = await readiness(ctx, settings);
      const need = args.mode === "dry_run" ? ["events", "webhook"] : reachesPeople(args) ? ["events", "webhook", "logistics", "founder", "replies", "host_alerts"] : ["events", "webhook", "logistics", "founder", "test_inbox"];
      const missing = items.filter((item) => need.includes(item.id) && !item.ok);
      if (missing.length) throw userError(`Not yet: ${missing.map((item) => item.words).join(". ")}.`);
    }
    // From here on, only new bookings: turning it on, or opening it to everyone, never writes to people already booked.
    const fresh = (settings.mode === "off" && args.mode !== "off") || (reachesPeople(args) && !reachesPeople(settings));
    await saveSettings(ctx, { mode: args.mode, audience: args.audience, ...(fresh ? { activatedAt: Date.now() } : {}), updatedBy: ctx.staff._id });
    await note(ctx, null, "settings", `Set to ${args.mode === "off" ? "off" : `${args.mode === "live" ? "live" : "dry run"}, ${args.audience === "test" ? "test inbox only" : "everyone who books"}`}`, ctx.staff._id);
    return null;
  },
});

export const save = staffMutation({
  capability: "growth.senders",
  args: {
    owners: v.optional(v.object({ confirmation: ownerValidator, changes: ownerValidator, cancellation: ownerValidator, reminder_day: ownerValidator, join: ownerValidator })),
    /** Said whenever a notice moves to Selestial: Cal.com's own copy was seen to be off. */
    calcomOff: v.optional(v.boolean()),
    founder: v.optional(v.object({ prep: v.boolean(), no_show: v.boolean(), recap: v.boolean(), check_in: v.boolean() })),
    prepReview: v.optional(v.boolean()),
    hiringVersion: v.optional(v.union(v.literal("preferred"), v.literal("tools"), v.literal("role"))),
    timing: v.optional(v.object({ prepDelayMinutes: v.number(), prepMinRemainingMinutes: v.number(), dayReminderMinNoticeHours: v.number(), joinLeadMinutes: v.number(), joinMinNoticeMinutes: v.number(), spacingHours: v.number(), checkInBusinessDays: v.number(), founderWindow: v.object({ startHour: v.number(), endHour: v.number() }), smsWindow: v.object({ startHour: v.number(), endHour: v.number() }) })),
    research: v.optional(v.object({ mode: v.union(v.literal("off"), v.literal("review"), v.literal("approved_sentences")), monthlyLookups: v.number(), monthlySearches: v.number() })),
    sms: v.optional(v.object({ join: v.boolean(), confirmation: v.boolean(), changes: v.boolean(), linksAllowed: v.boolean(), inviteVerified: v.boolean(), monthlyTexts: v.number() })),
  },
  handler: async (ctx, args) => {
    const settings = await sequenceSettings(ctx);
    const patch: Partial<SequenceSettings> = {};
    if (args.owners) {
      const taking = (Object.keys(args.owners) as (keyof typeof args.owners)[]).some((name) => args.owners![name] === "selestial" && settings.owners[name] !== "selestial");
      if (taking && !args.calcomOff) throw userError("Turn that notice off in Cal.com first and confirm it here, or people get two.");
      patch.owners = args.owners;
    }
    if (args.founder) patch.founder = args.founder;
    if (args.prepReview !== undefined) patch.prepReview = args.prepReview;
    if (args.hiringVersion) patch.hiringVersion = args.hiringVersion;
    if (args.timing) {
      const t = args.timing;
      const inside = (value: number, min: number, max: number) => Number.isInteger(value) && value >= min && value <= max;
      const window = (w: { startHour: number; endHour: number }, min: number, max: number) => inside(w.startHour, min, max) && inside(w.endHour, min, max) && w.startHour < w.endHour;
      const ok = inside(t.prepDelayMinutes, 1, 240) && inside(t.prepMinRemainingMinutes, 60, 1440) && inside(t.dayReminderMinNoticeHours, 25, 168) && inside(t.joinLeadMinutes, 5, 60) && inside(t.joinMinNoticeMinutes, 30, 240) && inside(t.spacingHours, 1, 12) && inside(t.checkInBusinessDays, 1, 10) && t.joinMinNoticeMinutes > t.joinLeadMinutes && window(t.founderWindow, 6, 21) && window(t.smsWindow, 8, 21);
      if (!ok) throw userError("One of those times is out of range. Texts stay between 8 am and 9 pm, and Malik’s notes between 6 am and 9 pm.");
      patch.timing = t;
    }
    if (args.research) {
      if (![args.research.monthlyLookups, args.research.monthlySearches].every((n) => Number.isInteger(n) && n >= 0 && n <= 1000)) throw userError("Monthly research limits go from 0 to 1,000.");
      patch.research = args.research;
    }
    if (args.sms) {
      if (!Number.isInteger(args.sms.monthlyTexts) || args.sms.monthlyTexts < 0 || args.sms.monthlyTexts > 5000) throw userError("The monthly text limit goes from 0 to 5,000.");
      if ((args.sms.join || args.sms.confirmation || args.sms.changes) && !(settings.sms.join || settings.sms.confirmation || settings.sms.changes)) {
        const texting = await smsReadiness(ctx, settings, Date.now());
        if (!texting.ready) throw userError(`Texts can’t be turned on yet: ${texting.items.find((item) => !item.ok)!.words}.`);
      }
      patch.sms = { ...settings.sms, ...args.sms };
    }
    await saveSettings(ctx, { ...patch, updatedBy: ctx.staff._id });
    await note(ctx, null, "settings", `Changed ${Object.keys(patch).join(", ") || "nothing"}`, ctx.staff._id);
    return null;
  },
});

/** Someone replied to a test note and saw the reply on its booking. Until then Malik's later notes wait for approval. */
export const confirmReplies = staffMutation({
  capability: "growth.senders",
  args: { confirmed: v.boolean() },
  handler: async (ctx, args) => {
    if (args.confirmed) {
      const seen = await ctx.db
        .query("demoReplies")
        .filter((q) => q.and(q.eq(q.field("channel"), "email"), q.neq(q.field("kind"), "unverified")))
        .first();
      if (!seen) throw userError("No reply has arrived here yet. Reply to a test note first.");
    }
    await saveSettings(ctx, { repliesVerifiedAt: args.confirmed ? Date.now() : undefined, repliesVerifiedBy: args.confirmed ? ctx.staff._id : undefined, updatedBy: ctx.staff._id });
    await note(ctx, null, "settings", args.confirmed ? "Confirmed that replies to Malik arrive here" : "Took back the reply confirmation", ctx.staff._id);
    return null;
  },
});

/** The recruiting video in hiring notes. It's used only once its page opened for a stranger. */
export const setVideo = staffMutation({
  capability: "growth.senders",
  args: { url: v.union(v.string(), v.null()), enabled: v.boolean() },
  handler: async (ctx, args) => {
    const url = args.url?.trim() || undefined;
    if (url && !/^https:\/\/[^\s<>"]{4,400}$/.test(url)) throw userError("Paste the video’s https link.");
    const settings = await sequenceSettings(ctx);
    const same = url !== undefined && url === settings.video.url;
    await saveSettings(ctx, { video: { ...(url ? { url } : {}), enabled: args.enabled && url !== undefined, ...(same && settings.video.checkedAt !== undefined ? { checkedAt: settings.video.checkedAt } : {}), ...(same && settings.video.problem ? { problem: settings.video.problem } : {}) }, updatedBy: ctx.staff._id });
    await note(ctx, null, "settings", url ? `Hiring video ${args.enabled ? "on" : "off"}` : "Hiring video removed", ctx.staff._id);
    if (url) await ctx.scheduler.runAfter(0, internal.demoFollowUp.openVideo, { url });
    return null;
  },
});

export const openVideo = internalAction({
  args: { url: v.string() },
  handler: async (ctx, args) => {
    const page = await fetchPublicPage((url, init) => fetch(url, init), new URL(args.url), { userAgent: READER });
    const locked = page.ok && (/<input[^>]+type=["']password["']/i.test(page.html) || /\b(sign in|log in) to (view|watch|continue)\b|\b(private video|video unavailable)\b/i.test(page.html));
    await ctx.runMutation(internal.demoFollowUp.videoOpened, { url: args.url, ...(page.ok ? (locked ? { problem: "The page asks people to sign in" } : {}) : { problem: page.note }) });
  },
});

export const videoOpened = internalMutation({
  args: { url: v.string(), problem: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const settings = await sequenceSettings(ctx);
    if (settings.video.url !== args.url) return;
    await saveSettings(ctx, { video: { url: args.url, enabled: settings.video.enabled, checkedAt: Date.now(), ...(args.problem ? { problem: args.problem.slice(0, 200) } : {}) } });
  },
});

/** The last few changes to the switches. */
export const settingsHistory = staffQuery({
  capability: "growth.read",
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db
      .query("demoAudit")
      .withIndex("by_chain", (q) => q.eq("chainId", undefined))
      .order("desc")
      .take(20);
    const out = [];
    for (const row of rows) {
      const staff = row.staffId ? await ctx.db.get(row.staffId) : null;
      out.push({ id: row._id, words: row.words, at: row.at, by: staff ? staff.name || staff.email : null });
    }
    return out;
  },
});
