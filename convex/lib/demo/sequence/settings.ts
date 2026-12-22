/**
 * What is switched on, who may be written to, and as whom (docs/sales/demo-follow-up.md, "Turning it on").
 *
 * Everything starts off. A message really goes only when all of these agree: the mode is live, the deployment says so
 * (DEMO_SEQUENCE_SENDING), the booking's event type and host are on the server's list, the step's owner is Selestial,
 * and the recipient is the test inbox or the audience is everyone.
 *
 * Deployment settings, server-side only:
 *   DEMO_CAL_EVENT_TYPE_IDS     Cal.com event type ids that are Selestial sales calls, comma-separated. No default.
 *   DEMO_CAL_ORGANIZERS         Cal.com organizer ids or usernames who host them, comma-separated. No default.
 *   DEMO_SEQUENCE_SENDING       "on" lets live mode really send
 *   DEMO_SEQUENCE_TEST_INBOX    the internal inbox used while the audience is "test"
 *   DEMO_SEQUENCE_TEST_HANDSET  the internal mobile used while the audience is "test"
 *   DEMO_FOUNDER_EMAIL_FROM     Malik's verified sending address. Never guessed.
 *   DEMO_HOST_EMAIL             where Malik is told a reply or a decision is waiting
 *   DEMO_SMS_FROM, DEMO_SMS_PROFILE_ID   the approved number for these texts and its own Telnyx messaging profile
 */
import type { Doc } from "../../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../../_generated/server";
import { addressOf, displayName, domainOf, isVerifiedFrom, mockSending, platformSender, verifiedDomains } from "../../email/senders";
import { growthNumber, replyDomain } from "../../growth/senders";
import { normalEmail, normalPhone } from "../../growth/policy";
import { telnyxConfigured, telnyxWebhookUrl } from "../../messaging/telnyx";
import { platformNumbers, platformSender as platformSmsSender } from "../../platform/senders";
import { providerOf } from "../chain";
import { FOUNDER_NAME } from "./copy";
import type { StepKind } from "./schema";
import { DEFAULT_TIMING } from "./time";

type Ctx = QueryCtx | MutationCtx;
export type SequenceSettings = Omit<Doc<"demoSequenceSettings">, "_id" | "_creationTime">;

export const DEFAULTS: SequenceSettings = {
  key: "main",
  mode: "off",
  audience: "test",
  // Cal.com sends all of these today. Each moves to Selestial only once Cal.com's own copy is confirmed off.
  owners: { confirmation: "cal", changes: "cal", cancellation: "cal", reminder_day: "cal", join: "cal" },
  founder: { prep: true, no_show: true, recap: true, check_in: false },
  prepReview: false,
  hiringVersion: "preferred",
  timing: DEFAULT_TIMING,
  video: { enabled: false },
  research: { mode: "off", monthlyLookups: 60, monthlySearches: 60 },
  sms: { join: false, confirmation: false, changes: false, linksAllowed: false, inviteVerified: false, monthlyTexts: 200 },
  updatedAt: 0,
};

const row = (ctx: Ctx) =>
  ctx.db
    .query("demoSequenceSettings")
    .withIndex("by_key", (q) => q.eq("key", "main"))
    .first();

export async function sequenceSettings(ctx: Ctx): Promise<SequenceSettings> {
  return (await row(ctx)) ?? DEFAULTS;
}

export async function saveSettings(ctx: MutationCtx, patch: Partial<SequenceSettings>): Promise<SequenceSettings> {
  const now = Date.now();
  const existing = await row(ctx);
  if (existing) await ctx.db.patch(existing._id, { ...patch, updatedAt: now });
  else await ctx.db.insert("demoSequenceSettings", { ...DEFAULTS, ...patch, updatedAt: now });
  return (await row(ctx))!;
}

const env = (name: string) => process.env[name]?.trim() || undefined;
const list = (name: string) => (env(name) ?? "").split(",").map((item) => item.trim().toLowerCase()).filter(Boolean);

export const sendingAllowed = () => env("DEMO_SEQUENCE_SENDING")?.toLowerCase() === "on";
export const testInbox = () => normalEmail(env("DEMO_SEQUENCE_TEST_INBOX"));
export const testHandset = () => normalPhone(env("DEMO_SEQUENCE_TEST_HANDSET"));
export const hostEmail = () => normalEmail(env("DEMO_HOST_EMAIL"));

// ── Which bookings ───────────────────────────────────────────────────────────────────────────────

export const allowlist = () => ({ eventTypes: list("DEMO_CAL_EVENT_TYPE_IDS").filter((id) => /^\d+$/.test(id)), organizers: list("DEMO_CAL_ORGANIZERS") });

/** Why a booking isn't one of Selestial's own sales calls, or null when it is. The event's title is never read. */
export function notASalesCall(booking: Doc<"demoBookings">): string | null {
  if (providerOf(booking) !== "cal") return "It wasn’t booked on Cal.com";
  const { eventTypes, organizers } = allowlist();
  if (!eventTypes.length || !organizers.length) return "No sales call event is listed on the server (DEMO_CAL_EVENT_TYPE_IDS and DEMO_CAL_ORGANIZERS)";
  if (booking.eventTypeId === undefined || !eventTypes.includes(String(booking.eventTypeId))) return "Its event type isn’t a listed sales call";
  const host = [booking.organizerId === undefined ? null : String(booking.organizerId), booking.organizerUsername?.toLowerCase() ?? null];
  if (!host.some((id) => id !== null && organizers.includes(id))) return "Its host isn’t a listed sales call host";
  return null;
}

/** Selestial's own people trying the calendar: followed up like anyone in the test audience, and never counted. */
export function isTestRecipient(email: string, organizerEmail: string | null): boolean {
  return email === testInbox() || email === organizerEmail || verifiedDomains().includes(domainOf(email)) || domainOf(email) === "selestial.io";
}

// ── Who each step belongs to ─────────────────────────────────────────────────────────────────────

export const FOUNDER_KINDS: readonly StepKind[] = ["prep", "no_show", "recap", "check_in"];
export const isFounder = (kind: StepKind) => FOUNDER_KINDS.includes(kind);
export const isText = (kind: StepKind) => kind.startsWith("text_");

const OWNER_WORDS = { cal: "Cal.com sends this one", none: "Nobody is set to send this one", selestial: "" } as const;

/** Why this kind isn't Selestial's to send now, or null when it is. */
export function notOurs(kind: StepKind, settings: SequenceSettings): string | null {
  const owner = (which: keyof SequenceSettings["owners"]) => OWNER_WORDS[settings.owners[which]] || null;
  switch (kind) {
    case "confirmation":
      return owner("confirmation");
    case "rescheduled":
      return owner("changes");
    case "canceled":
      return owner("cancellation");
    case "reminder_day":
      return owner("reminder_day");
    case "join":
      return owner("join");
    case "text_confirmation":
      return settings.sms.confirmation ? null : "Confirmation texts are off";
    case "text_rescheduled":
    case "text_canceled":
      return settings.sms.changes ? null : "Schedule-change texts are off";
    default:
      return settings.founder[kind as keyof SequenceSettings["founder"]] ? null : "This note is switched off";
  }
}

// ── Senders ──────────────────────────────────────────────────────────────────────────────────────

export type EmailSender = { ok: true; from: string; replyTo: string } | { ok: false; words: string };

export function logisticsSender(replyKey: string): EmailSender {
  const sender = platformSender();
  if (!sender.ok) return { ok: false, words: "Selestial’s notice address (NOTIFY_EMAIL_FROM) isn’t set up." };
  // A reply to an appointment email is still a person writing to Selestial about their call: it comes to the booking.
  const reply = replyAddress(replyKey);
  if (!reply && !sender.replyTo) return { ok: false, words: "Replies to appointment emails have nowhere to go (GROWTH_REPLY_DOMAIN or PLATFORM_REPLY_TO)." };
  return { ok: true, from: sender.from, replyTo: reply ?? sender.replyTo! };
}

export function founderSender(replyKey: string): EmailSender {
  const address = addressOf(env("DEMO_FOUNDER_EMAIL_FROM")) ?? (mockSending() ? "malik@mail.selestial.test" : null);
  if (!address) return { ok: false, words: "Malik’s sending address (DEMO_FOUNDER_EMAIL_FROM) isn’t set." };
  const from = `"${displayName(FOUNDER_NAME)}" <${address}>`;
  if (!isVerifiedFrom(from)) return { ok: false, words: "Malik’s sending address isn’t on a verified sending domain." };
  const replyTo = replyAddress(replyKey);
  if (!replyTo) return { ok: false, words: "Replies to Malik can’t be received yet (GROWTH_REPLY_DOMAIN isn’t set)." };
  return { ok: true, from, replyTo };
}

export function replyAddress(replyKey: string): string | null {
  const domain = replyDomain();
  return domain ? `d-${replyKey}@${domain}` : null;
}

/** The booking a reply address names, if one of the recipients is one. */
export function replyKeyIn(recipients: readonly string[]): string | null {
  const domain = replyDomain();
  if (!domain) return null;
  for (const recipient of recipients) {
    const match = addressOf(recipient)?.match(/^d-([0-9a-f]{32})@(.+)$/);
    if (match && match[2] === domain) return match[1];
  }
  return null;
}

// ── The texting number ───────────────────────────────────────────────────────────────────────────

const mockSms = () => env("MESSAGING_PROVIDER")?.toLowerCase() === "mock";

export function demoSmsSender(): { from: string; profileId: string } | null {
  const from = normalPhone(env("DEMO_SMS_FROM"));
  const profileId = env("DEMO_SMS_PROFILE_ID");
  return from && profileId ? { from, profileId } : null;
}

export type SmsCheck = { id: string; ok: boolean; words: string };
const CHECK_LIFE_MS = 30 * 86_400_000;

/**
 * Everything that must be true before any appointment text goes, each in words. One failing item blocks them all.
 * The account's own facts come from the last read of Telnyx (convex/demoTexts.ts checkNumber), never from a guess.
 */
export async function smsReadiness(ctx: Ctx, settings: SequenceSettings, now: number): Promise<{ ready: boolean; items: SmsCheck[] }> {
  const items: SmsCheck[] = [];
  const add = (id: string, ok: boolean, good: string, bad: string) => items.push({ id, ok, words: ok ? good : bad });
  const sender = demoSmsSender();
  add("number", sender !== null, "A number and messaging profile are set for appointment texts", "No number is set for appointment texts (DEMO_SMS_FROM and DEMO_SMS_PROFILE_ID)");
  if (sender) {
    const notices = platformNumbers().includes(sender.from) || (["codes", "notices"] as const).some((which) => platformSmsSender(which)?.messagingProfileId === sender.profileId);
    add("not_codes", !notices, "It isn’t the sign-in code or notice number, or on their messaging profile", "It’s Selestial’s sign-in code or notice number, or on that profile, which may not carry sales call texts");
    add("not_growth", growthNumber() !== sender.from, "It isn’t the Growth number", "It’s the Growth number: replies would go to the Growth inbox, not to the booking");
    const tenant = await ctx.db
      .query("complianceProfiles")
      .withIndex("by_sms_number", (q) => q.eq("messaging.smsNumber", sender.from))
      .first();
    add("not_tenant", tenant === null, "It isn’t a cleaning company’s number", "It’s a cleaning company’s number");
  }
  add("credentials", mockSms() || (telnyxConfigured() && Boolean(env("TELNYX_PUBLIC_KEY")) && telnyxWebhookUrl() !== null), "Telnyx is connected, with signed delivery reports", "Telnyx’s key, webhook key or webhook address is missing");
  const check = settings.sms.check;
  const current = check && sender && check.from === sender.from && check.profileId === sender.profileId && now - check.at < CHECK_LIFE_MS;
  if (current) items.push(...check.items);
  else add("account", false, "", "Telnyx hasn’t been read for this number in the last 30 days: use Check Telnyx");
  add("use_case", settings.sms.useCaseConfirmedAt !== undefined, "Staff confirmed the registered use case covers sales call appointment texts, with this opt-in wording", "Nobody has confirmed that the registered use case covers sales call appointment texts, with this opt-in wording");
  return { ready: items.every((item) => item.ok), items };
}
