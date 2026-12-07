/**
 * The mailbox Prospector writes from, and how much it may send today (decisions 1 and 4).
 *
 * Prospector sends only from a mailbox the Owner connected with the Outreach purpose and permission to send: never
 * through Resend or any shared Selestial sender. Without one, emails are prepared and wait. Gmail sends today;
 * a Microsoft 365 mailbox is recognised and waits until that connection can send.
 *
 * The daily limit counts new businesses (first emails) per weekday per mailbox. It rises from `dailyNew` to
 * `dailyNewAfterRamp` once the mailbox has sent for two weeks with few bounces; past the stop rate, new outreach
 * pauses for a person to look.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { localClock } from "./schedule";
import { DEFAULTS } from "./spec";

const DAY = 24 * 60 * 60 * 1000;
/** Below this many first emails in two weeks, a bounce rate says too little to act on. */
const MIN_SAMPLE = 20;

export type MailboxView = {
  state: "none" | "connected" | "needs_reconnect" | "not_supported";
  address: string | null;
  ok: boolean;
  words: string;
};

/** The company's outreach mailbox: connected for Outreach, allowed to send, not disconnected. A working one first. */
export async function outreachMailboxOf(ctx: Pick<QueryCtx, "db">, companyId: Id<"companies">): Promise<Doc<"mailboxConnections"> | null> {
  const rows = (
    await ctx.db
      .query("mailboxConnections")
      .withIndex("by_company", (q) => q.eq("companyId", companyId))
      .take(20)
  ).filter((row) => row.canSend && row.status !== "disconnected" && (row.purposes ?? []).includes("outreach"));
  return rows.find((row) => row.status === "connected" && row.provider !== "microsoft") ?? rows[0] ?? null;
}

export function mailboxView(connection: Doc<"mailboxConnections"> | null): MailboxView {
  if (!connection) return { state: "none", address: null, ok: false, words: "No outreach mailbox. Emails are prepared and wait until you connect one in Settings › Integrations." };
  if (connection.provider === "microsoft") return { state: "not_supported", address: connection.address, ok: false, words: `${connection.address} is a Microsoft 365 mailbox. Sending from Microsoft 365 isn't available yet, so emails wait.` };
  if (connection.status !== "connected") return { state: "needs_reconnect", address: connection.address, ok: false, words: `${connection.address} needs reconnecting before anything is sent.` };
  return { state: "connected", address: connection.address, ok: true, words: `Sending from ${connection.address}, your own mailbox.` };
}

/** Midnight today where the company is: "today" for the mailbox's limit. */
export function startOfToday(now: number, zone: string): number {
  const clock = localClock(now, zone);
  return now - clock.minutes * 60_000 - (now % 60_000);
}

export type Allowance = {
  /** First emails allowed today, and how many went. */
  limit: number;
  sentToday: number;
  /** Whether the higher limit applies. */
  ramped: boolean;
  /** First emails in the last two weeks and how many of their threads ended in a bounce. */
  recent: number;
  bounced: number;
  /** Past the stop rate: new outreach should pause for a person to look. */
  tooManyBounces: boolean;
  words: string;
};

/**
 * Today's allowance for one mailbox. Reads first emails by when they went, so a message prepared last week and
 * sent today counts today.
 */
export async function allowanceOf(ctx: Pick<QueryCtx, "db">, input: { companyId: Id<"companies">; address: string; limits: Doc<"prospectorSettings">["limits"]; zone: string; now: number }): Promise<Allowance> {
  const { now } = input;
  const since = now - DEFAULTS.rampAfterDays * DAY;
  const sent = (
    await ctx.db
      .query("prospectorMessages")
      .withIndex("by_company_sent", (q) => q.eq("companyId", input.companyId).gte("sentAt", Math.min(since, startOfToday(now, input.zone))))
      .take(3000)
  ).filter((row) => row.direction === "out" && row.kind === "first" && (row.state === "sent" || row.state === "unconfirmed" || row.state === "sending") && row.from === input.address);
  const today = startOfToday(now, input.zone);
  const sentToday = sent.filter((row) => (row.sentAt ?? 0) >= today).length;
  const recent = sent.filter((row) => (row.sentAt ?? 0) >= since).length;
  const bounced = (
    await ctx.db
      .query("prospectorSequences")
      .withIndex("by_company_state", (q) => q.eq("companyId", input.companyId).eq("state", "stopped"))
      .order("desc")
      .take(500)
  ).filter((row) => row.stopReason === "bounced" && (row.endedAt ?? 0) >= since).length;

  // The first email this mailbox ever sent for Prospector: the ramp starts there. Another mailbox's history doesn't
  // count: a newly connected mailbox warms up from its own first email. Bounded: a mailbox whose earlier sends are
  // beyond the window read is treated as still warming up, the cautious side.
  const sentBeforeWindow = (
    await ctx.db
      .query("prospectorMessages")
      .withIndex("by_company_sent", (q) => q.eq("companyId", input.companyId).gt("sentAt", 0).lte("sentAt", since))
      .take(3000)
  ).some((row) => row.direction === "out" && row.from === input.address);
  const started = sentBeforeWindow || sent.length > 0;
  const rate = recent ? bounced / recent : 0;
  const clean = recent < MIN_SAMPLE || rate <= DEFAULTS.rampMaxBounceRate;
  const ramped = sentBeforeWindow && clean;
  const limit = ramped ? input.limits.dailyNewAfterRamp : input.limits.dailyNew;
  const tooManyBounces = recent >= MIN_SAMPLE && rate > DEFAULTS.stopBounceRate;
  const words = `${sentToday} of ${limit} new businesses today${ramped ? "" : started ? `; rises to ${input.limits.dailyNewAfterRamp} after two clean weeks` : ""}.`;
  return { limit, sentToday, ramped, recent, bounced, tooManyBounces, words };
}
