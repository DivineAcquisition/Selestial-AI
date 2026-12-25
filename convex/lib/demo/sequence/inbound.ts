/**
 * What comes back: delivery reports, email replies to a booking's own address, and texts to the appointment number.
 *
 * A reply is data. It is filed on the booking, Malik's automatic notes stop, and a person answers. Nothing anyone writes
 * moves or cancels an appointment: that happens in Cal.com, and only its signed delivery changes a booking.
 */
import { internal } from "../../../_generated/api";
import type { Doc, Id } from "../../../_generated/dataModel";
import type { MutationCtx } from "../../../_generated/server";
import { allow } from "../../rateLimit";
import { normalEmail, normalPhone } from "../../growth/policy";
import { suppress } from "../../growth/records";
import { bareAddress, replyText } from "../../sales/replyAddress";
import { maskEmail, maskPhone } from "./copy";
import { closeStep, isOpen, note, openDemoTask, stepsOf } from "./engine";
import { demoSmsSender, hostEmail, isText, replyKeyIn } from "./settings";
import { HOUR, MINUTE } from "./time";

type Chain = Doc<"demoChains">;

const UNSUBSCRIBE = /^\s*(please\s+)?(unsubscribe|stop|remove me|opt.?out|no more emails)\b/i;
const CANCEL = /\b(cancel|call (it )?off|can(no|')?t make it|won't make it|not going to make it)\b/i;
const MOVE = /\b(re-?schedul\w*|move (it|the|our|my)|another (time|day)|different (time|day)|push (it|the|our|back)|can we do|could we do|later in the (day|week)|(mon|tues|wednes|thurs|fri|satur|sun)day (instead|work))\b/i;

/** What a reply seems to ask about the appointment. Only ever decides what staff see and whether reminders wait. */
export function intentOf(body: string): "cancel_request" | "move_request" | "reply" {
  const text = body.replace(/’/g, "'");
  return MOVE.test(text) ? "move_request" : CANCEL.test(text) ? "cancel_request" : "reply";
}

/** They wrote back: Malik's automatic notes stop on every channel. Appointment emails go on, unless they asked to change it. */
async function afterReply(ctx: MutationCtx, chain: Chain, kind: "reply" | "cancel_request" | "move_request", channel: "email" | "sms", at: number) {
  const now = Date.now();
  const asked = kind === "cancel_request" ? "They asked to cancel" : kind === "move_request" ? "They asked for another time" : null;
  await ctx.db.patch(chain._id, {
    founderPaused: { at: now, reason: "They replied: write back yourself" },
    // A question about the time holds the reminders until someone settles it in Cal.com or here.
    ...(asked && chain.state === "upcoming" ? { hold: { at: now, reason: `${asked}: settle it in Cal.com` } } : {}),
    updatedAt: now,
  });
  for (const step of await stepsOf(ctx, chain._id)) if (isOpen(step) && step.sender === "malik" && step.kind !== "recap") await closeStep(ctx, step, "canceled", "They replied first", "Write back yourself");
  await note(ctx, chain._id, "reply", `Replied by ${channel === "sms" ? "text" : "email"}`);
  await openDemoTask(ctx, chain._id, `reply:${chain._id}:${at}`, asked ? `${asked} by ${channel === "sms" ? "text" : "email"}` : `They replied by ${channel === "sms" ? "text" : "email"}`, asked ? "Change it in Cal.com if that’s what they want. Reminders wait until then." : undefined);
}

async function seenBefore(ctx: MutationCtx, key: string) {
  return (
    (await ctx.db
      .query("demoReplies")
      .withIndex("by_provider_key", (q) => q.eq("providerKey", key))
      .first()) !== null
  );
}

/** An email to d-<key>@GROWTH_REPLY_DOMAIN. Null when no recipient is one, so the caller goes on. */
export async function receiveDemoEmail(ctx: MutationCtx, args: { providerId: string; from: string; recipients: string[]; subject: string; text: string; automatic: boolean; failedAuthentication: boolean; receivedAt: number }): Promise<{ taken: boolean; why: string } | null> {
  const key = replyKeyIn(args.recipients);
  if (!key) return null;
  const chain = await ctx.db
    .query("demoChains")
    .withIndex("by_reply_key", (q) => q.eq("replyKey", key))
    .unique();
  if (!chain) return { taken: false, why: "no_booking" };
  if (await seenBefore(ctx, args.providerId)) return { taken: true, why: "duplicate" };
  if (args.automatic) return { taken: false, why: "automatic" };
  const from = bareAddress(args.from);
  if (!from) return { taken: false, why: "no_sender" };
  // Mail programs' own Unsubscribe button sends a message whose body can be empty.
  const written = replyText(args.text).slice(0, 8000);
  const body = written || (UNSUBSCRIBE.test(args.subject) ? args.subject : "");
  if (!body) return { taken: false, why: "empty" };
  if (!(await allow(ctx, `demo-inbound-email:${chain._id}`, 60, HOUR))) return { taken: false, why: "limited" };
  const at = Math.min(args.receivedAt, Date.now());
  const theirs = normalEmail(from) === chain.email && !args.failedAuthentication;
  const optOut = theirs && UNSUBSCRIBE.test(body);
  const kind = !theirs ? "unverified" : optOut ? "opt_out" : intentOf(body);
  await ctx.db.insert("demoReplies", { chainId: chain._id, channel: "email", kind, from, ...(args.subject ? { subject: args.subject.slice(0, 200) } : {}), body, providerKey: args.providerId, at });
  if (!theirs) {
    // Malik is copied on these emails, and a plain Reply to his copy comes here instead of to the person.
    if (!args.failedAuthentication && normalEmail(from) === hostEmail()) {
      await openDemoTask(ctx, chain._id, `host-reply:${args.providerId}`, "Malik replied to his copy: check it reached them", "A plain Reply comes only here. Use Reply all, or write to them directly.");
      return { taken: true, why: "host" };
    }
    // Kept for a person, and read as nobody's word.
    await openDemoTask(ctx, chain._id, `unverified:${args.providerId}`, args.failedAuthentication ? "A reply on this booking failed the sender checks" : "Someone else wrote to this booking’s reply address", "Decide whether it’s them before answering.");
    return { taken: true, why: "unverified_sender" };
  }
  if (optOut) {
    await suppress(ctx, chain.email, "email", "Opted out (reply_stop)");
    await ctx.db.patch(chain._id, { founderPaused: { at: Date.now(), reason: "They asked for no more notes" }, updatedAt: Date.now() });
    for (const step of await stepsOf(ctx, chain._id)) if (isOpen(step) && step.sender === "malik") await closeStep(ctx, step, "suppressed", "They asked for no more notes");
    await note(ctx, chain._id, "opt_out", "Asked for no more notes by email. Appointment emails still go.");
    return { taken: true, why: "opt_out" };
  }
  await afterReply(ctx, chain, kind as "reply", "email", at);
  return { taken: true, why: "demo" };
}

export type Keyword = "stop" | "help" | "start" | "plain_stop" | "ignored";

/**
 * A text to the appointment number. Null when the number isn't ours, so the caller goes on. Routed by the number and
 * its messaging profile first; only then is anyone looked up, and never among a company's records.
 */
export async function receiveDemoSms(ctx: MutationCtx, args: { to: string; from: string; body: string; receivedAt: number; providerId?: string; profileId?: string; keyword: Keyword; answered: boolean }): Promise<{ kind: "demo_number"; replied: boolean } | null> {
  const sender = demoSmsSender();
  const done = { kind: "demo_number" as const, replied: args.answered };
  if (!sender || normalPhone(args.to) !== sender.from) return null;
  const from = normalPhone(args.from);
  if (!from) return done;
  const key = args.providerId ?? `sms:${from}:${args.receivedAt}`;
  if (await seenBefore(ctx, key)) return done;
  if (!(await allow(ctx, `demo-inbound-sms:${from}`, 60, HOUR))) return done;
  if (args.profileId && args.profileId !== sender.profileId) {
    await openDemoTask(ctx, null, `profile:${args.profileId}`, "The appointment number is on a different messaging profile", "Texts to it are being kept but not matched. Check the number in Telnyx.");
    return done;
  }
  const at = Math.min(args.receivedAt, Date.now());
  const body = args.body.slice(0, 1600);
  const consents = await ctx.db
    .query("demoSmsConsents")
    .withIndex("by_phone", (q) => q.eq("phone", from))
    .collect();
  const chains: Chain[] = [];
  for (const id of new Set(consents.map((row) => row.chainId))) {
    const chain = await ctx.db.get(id);
    if (chain) chains.push(chain);
  }
  const live = chains.filter((chain) => chain.state === "upcoming" || chain.state === "waiting" || chain.endTime > at - 14 * 24 * HOUR);
  const one = live.length === 1 ? live[0] : null;
  const file = (kind: Doc<"demoReplies">["kind"], candidates?: Id<"demoChains">[]) => ctx.db.insert("demoReplies", { ...(one ? { chainId: one._id } : {}), ...(candidates?.length ? { candidates } : {}), channel: "sms", kind, from, body, providerKey: key, at });

  if (args.keyword === "stop" || args.keyword === "plain_stop") {
    // Kept whether or not we know who it is, and before anything else.
    await suppress(ctx, from, "sms", "Opted out (reply_stop)");
    for (const row of consents) if (row.revokedAt === undefined) await ctx.db.patch(row._id, { revokedAt: at, revokedWhy: "Texted to stop" });
    for (const chain of chains) {
      for (const step of await stepsOf(ctx, chain._id)) if (isOpen(step) && isText(step.kind)) await closeStep(ctx, step, "suppressed", "They opted out of texts");
      await note(ctx, chain._id, "opt_out", "Opted out of texts. Appointment emails still go.");
    }
    await file("opt_out");
    // Carriers read CANCEL as STOP. Texts stop, and a person asks whether they also meant the appointment.
    if (/^\s*cancel\b/i.test(body)) for (const chain of live) if (chain.state === "upcoming") await openDemoTask(ctx, chain._id, `cancel_word:${chain._id}`, "They texted CANCEL", "That stopped texts. Ask by email whether they also want to cancel the call; the booking is still on.");
    return done;
  }
  if (args.keyword === "help") {
    // The messaging profile answers HELP. If it didn't, a person does.
    if (!args.answered) await openDemoTask(ctx, one?._id ?? null, `help:${from}`, "Someone texted HELP and got no answer", "Turn on the HELP reply on the messaging profile.");
    return done;
  }
  if (args.keyword === "start") {
    const rows = await ctx.db
      .query("growthSuppressions")
      .withIndex("by_address", (q) => q.eq("address", from).eq("channel", "sms"))
      .collect();
    // It lifts only what a STOP put there. Texts still need a new yes for the appointment.
    for (const row of rows) if (/\(reply_stop\)/.test(row.reason)) await ctx.db.delete(row._id);
    for (const chain of live) await note(ctx, chain._id, "opt_in", "Texted START: the opt-out is lifted, and texts still need a new yes");
    return done;
  }
  if (one) {
    const kind = intentOf(body);
    await file(kind);
    await afterReply(ctx, one, kind, "sms", at);
    return done;
  }
  await file(
    "unresolved",
    live.map((chain) => chain._id),
  );
  if (live.length > 1) {
    // It could be about any of them, so Malik's notes stop on all of them until someone says which.
    for (const chain of live) {
      await ctx.db.patch(chain._id, { founderPaused: { at: Date.now(), reason: "They replied: write back yourself" }, updatedAt: Date.now() });
      for (const step of await stepsOf(ctx, chain._id)) if (isOpen(step) && step.sender === "malik" && step.kind !== "recap") await closeStep(ctx, step, "canceled", "They replied first", "Write back yourself");
    }
  }
  await openDemoTask(ctx, null, `unresolved:${key}`, live.length > 1 ? "A text could be about more than one booking" : "Someone texted the appointment number", `From ${maskPhone(from)}. ${live.length > 1 ? "Pick the booking it belongs to." : "No booking has this number."}`);
  return done;
}

// ── Delivery reports ─────────────────────────────────────────────────────────────────────────────

export type ReceiptOutcome = "sent" | "delivered" | "failed" | "bounced" | "complained" | "suppressed" | "delayed" | "unconfirmed";

/** A report about one of these messages. False when it isn't one. */
export async function applyDemoReceipt(ctx: MutationCtx, args: { provider: string; providerMessageId: string; outcome: ReceiptOutcome; problem?: string; providerCost?: number }): Promise<boolean> {
  const attempt = await ctx.db
    .query("demoAttempts")
    .withIndex("by_provider_message", (q) => q.eq("provider", args.provider).eq("providerMessageId", args.providerMessageId))
    .first();
  if (!attempt) return false;
  await receiptFor(ctx, attempt, args);
  return true;
}

/**
 * An email with Malik copied was refused. The report doesn't say whose address it was, so the person isn't written off:
 * the next emails go to them alone, and a refusal then is about them.
 */
export async function copyRefused(ctx: MutationCtx, chainId: Id<"demoChains">) {
  const chain = await ctx.db.get(chainId);
  if (!chain) return;
  await ctx.db.patch(chainId, { copyOff: true, updatedAt: Date.now() });
  await openDemoTask(ctx, chainId, `copy:${chainId}`, `An email to ${maskEmail(chain.email)}, or Malik’s copy of it, didn’t arrive`, "Malik isn’t copied on the rest for this booking. Check both addresses, and retry the email if it still matters.");
}

export async function receiptFor(ctx: MutationCtx, attempt: Doc<"demoAttempts">, args: { outcome: ReceiptOutcome; problem?: string; providerCost?: number }) {
  const now = Date.now();
  const step = await ctx.db.get(attempt.stepId);
  const chain = await ctx.db.get(attempt.chainId);
  if (args.providerCost !== undefined) await ctx.db.patch(attempt._id, { providerCost: args.providerCost, updatedAt: now });
  const refused = args.outcome === "bounced" || args.outcome === "suppressed" || args.outcome === "complained";
  if (attempt.channel === "email" && refused && chain && attempt.copied && args.outcome !== "complained") await copyRefused(ctx, chain._id);
  else if (attempt.channel === "email" && refused && chain) {
    const address = attempt.message?.to ?? chain.email;
    await suppress(ctx, address, "email", args.outcome === "complained" ? "Reported as spam" : args.outcome === "bounced" ? "Bounced" : "Suppressed by the email provider");
    if (args.outcome === "complained") await ctx.db.patch(chain._id, { founderPaused: { at: now, reason: "They reported an email as spam" }, updatedAt: now });
    await openDemoTask(ctx, chain._id, `address:${chain._id}`, args.outcome === "complained" ? "They reported an email as spam" : `Email to ${maskEmail(address)} doesn’t arrive`, "No more email goes to this address. Reach them another way about the call.");
  }
  if (!step || args.outcome === "delayed") return;
  if (args.outcome === "sent") {
    if (attempt.state === "accepted") await ctx.db.patch(attempt._id, { state: "sent", updatedAt: now });
    return;
  }
  if (args.outcome === "delivered" || args.outcome === "complained") {
    await ctx.db.patch(attempt._id, { state: "delivered", updatedAt: now });
    if (step.state !== "delivered") await ctx.db.patch(step._id, { state: "delivered", deliveredAt: now, updatedAt: now });
    return;
  }
  // "Delivered" is the last word: a late "unconfirmed" or "failed" about the same message doesn't take it back.
  if (attempt.state === "delivered") return;
  if (args.outcome === "unconfirmed") {
    await ctx.db.patch(attempt._id, { state: "unconfirmed", updatedAt: now });
    if (step.state === "sent") await ctx.db.patch(step._id, { state: "unconfirmed", reason: "The carrier didn’t say whether it arrived", updatedAt: now });
    return;
  }
  if (attempt.state === "failed") return;
  await ctx.db.patch(attempt._id, { state: "failed", problem: args.problem?.slice(0, 200), message: undefined, updatedAt: now });
  if (!mayStillMatter(step)) return;
  if (attempt.channel === "sms" && (await fallBack(ctx, step, args.problem ?? "The text didn’t arrive"))) return;
  await ctx.db.patch(step._id, { state: "failed", reason: (args.problem ?? "It didn’t arrive").slice(0, 200), next: "Reach them another way if it matters", updatedAt: now });
}

const mayStillMatter = (step: Doc<"demoSteps">) => step.state === "sent" || step.state === "sending" || step.state === "unconfirmed";

/**
 * The one email that takes a join text's place: only after a failure the provider was certain of, once, while there is
 * still time to use the link. A text nobody can vouch for is never doubled.
 */
export async function fallBack(ctx: MutationCtx, step: Doc<"demoSteps">, problem: string): Promise<boolean> {
  const chain = await ctx.db.get(step.chainId);
  if (!chain || step.kind !== "join" || step.fallback || chain.state !== "upcoming" || step.occurrence !== chain.occurrence || Date.now() > chain.startTime - 2 * MINUTE) return false;
  await ctx.db.patch(step._id, { state: "scheduled", fallback: true, channel: "email", dueAt: Date.now(), attempts: 0, reason: `Text failed (${problem.slice(0, 120)}), so it goes by email`, updatedAt: Date.now() });
  await ctx.scheduler.runAfter(0, internal.demoSequence.deliver, { stepId: step._id });
  return true;
}
