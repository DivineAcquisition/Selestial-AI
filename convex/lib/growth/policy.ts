/**
 * Whether a Growth message may go, checked at the moment of sending (never only when it was drafted). Pure.
 *
 * The same checks run for a person's message and an automated one; automated messages have more of them:
 *
 *   every message     the emergency stop, a merged record, a suppressed address, revoked consent, no address,
 *                     SMS without a basis (granted consent, or answering a text they sent in the last 30 days)
 *   automated only    the automation mode, a paused prospect, a human takeover, a stage that no longer allows
 *                     sales sequences, an inbound reply since the step was planned, attempt limit, spacing,
 *                     the daily cap, the channel switched off, and the sending window in the prospect's time zone
 *   email automated   a basis to email: granted consent, or the prospect contacted Selestial first (a booking, a
 *                     website form, a message). A cold imported or outreach contact is never emailed by automation.
 */
export type Channel = "sms" | "email";
export type Consent = "unknown" | "granted" | "revoked";
export type Check = { rule: string; ok: boolean; why: string };

export type PolicyInput = {
  channel: Channel;
  automated: boolean;
  now: number;
  address: string | null;
  settings: {
    stopped: boolean;
    automation: "off" | "dry_run" | "live";
    channels: { sms: boolean; email: boolean };
    window: { startHour: number; endHour: number; days: number[] };
    limits: { maxAutomatedPerContact: number; minSpacingMinutes: number; dailyAutomatedCap: number };
    defaultTimeZone: string;
  };
  prospect: {
    merged: boolean;
    consent: Consent;
    suppressed: boolean;
    pausedAt: number | null;
    takeover: boolean;
    salesAllowed: boolean;
    /** For customer journeys (setup, activation, retention, expansion) the commercial stage doesn't apply. */
    customerMessage: boolean;
    timeZone: string | null;
    /** The prospect reached out first: a booking, a website capture or an inbound message. */
    initiated: boolean;
    lastInboundSmsAt: number | null;
    lastInboundAt: number | null;
    automatedSent: number;
    lastAutomatedAt: number | null;
  };
  /** For an automated message: when it was planned. A reply after that makes it out of date. */
  plannedAt?: number;
  automatedToday?: number;
};

export type Verdict = { kind: "send"; checks: Check[] } | { kind: "wait"; until: number; checks: Check[]; why: string } | { kind: "block"; checks: Check[]; why: string };

const DAY = 86_400_000;
const CONVERSATION_MS = 30 * DAY;

/** The hour (0–23) and weekday (0 = Sunday) in a time zone, or null if the zone can't be read. */
export function localClock(at: number, timeZone: string): { hour: number; day: number } | null {
  try {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", hourCycle: "h23", weekday: "short" }).formatToParts(new Date(at));
    const hour = Number(parts.find((p) => p.type === "hour")?.value);
    const day = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(parts.find((p) => p.type === "weekday")?.value ?? "");
    return Number.isFinite(hour) && day >= 0 ? { hour, day } : null;
  } catch {
    return null;
  }
}

/** The next moment inside the sending window, searched hour by hour (at most a week ahead). */
export function nextWindow(at: number, timeZone: string, window: { startHour: number; endHour: number; days: number[] }): number {
  const start = Math.ceil(at / 3_600_000) * 3_600_000;
  for (let i = 0; i < 24 * 8; i += 1) {
    const candidate = start + i * 3_600_000;
    const clock = localClock(candidate, timeZone);
    if (clock && window.days.includes(clock.day) && clock.hour >= window.startHour && clock.hour < window.endHour) return candidate;
  }
  return at + DAY;
}

export function inWindow(at: number, timeZone: string, window: { startHour: number; endHour: number; days: number[] }): boolean {
  const clock = localClock(at, timeZone);
  if (!clock) return false;
  return window.days.includes(clock.day) && clock.hour >= window.startHour && clock.hour < window.endHour;
}

export function decide(input: PolicyInput): Verdict {
  const checks: Check[] = [];
  const fail = (rule: string, why: string): Verdict => {
    checks.push({ rule, ok: false, why });
    return { kind: "block", checks, why };
  };
  const pass = (rule: string, why: string) => checks.push({ rule, ok: true, why });
  const { prospect, settings } = input;

  if (settings.stopped) return fail("global_stop", "All Growth sending is stopped");
  pass("global_stop", "Growth sending is not stopped");
  if (prospect.merged) return fail("merged", "This record was merged into another");
  if (!input.address) return fail("address", `No ${input.channel === "sms" ? "mobile number" : "email address"} on record`);
  pass("address", "Address on record");
  if (prospect.suppressed) return fail("suppression", "The address is on the suppression list");
  pass("suppression", "Not suppressed");
  if (prospect.consent === "revoked") return fail("consent", `${input.channel === "sms" ? "Text" : "Email"} consent was revoked`);
  if (input.channel === "sms") {
    const answering = prospect.lastInboundSmsAt !== null && input.now - prospect.lastInboundSmsAt < CONVERSATION_MS;
    if (prospect.consent !== "granted" && !answering) return fail("consent", "No text consent on record, and they haven't texted in the last 30 days");
    pass("consent", prospect.consent === "granted" ? "Text consent on record" : "Answering a text they sent");
  } else pass("consent", prospect.consent === "granted" ? "Email consent on record" : "Email not revoked");

  if (!input.automated) return { kind: "send", checks };

  if (settings.automation === "off") return fail("automation", "Growth automation is off");
  if (!settings.channels[input.channel]) return fail("channel", `Automated ${input.channel === "sms" ? "texts are" : "email is"} switched off`);
  if (input.channel === "email" && prospect.consent !== "granted" && !prospect.initiated) return fail("basis", "They haven't asked to hear from Selestial and gave no email consent");
  if (prospect.pausedAt !== null) return fail("paused", "Automation is paused for this prospect");
  if (prospect.takeover) return fail("takeover", "A person has taken over this conversation");
  if (!prospect.customerMessage && !prospect.salesAllowed) return fail("stage", "The opportunity is paid or closed: sales messages stop");
  pass("stage", "Stage still allows this message");
  if (input.plannedAt !== undefined && prospect.lastInboundAt !== null && prospect.lastInboundAt > input.plannedAt) return fail("reply", "They replied after this was planned");
  if (prospect.automatedSent >= settings.limits.maxAutomatedPerContact) return fail("attempts", `Already ${prospect.automatedSent} automated messages (limit ${settings.limits.maxAutomatedPerContact})`);
  pass("attempts", `${prospect.automatedSent} of ${settings.limits.maxAutomatedPerContact} automated messages`);
  if ((input.automatedToday ?? 0) >= settings.limits.dailyAutomatedCap) {
    checks.push({ rule: "daily_cap", ok: false, why: "Today's automated sending cap is reached" });
    return { kind: "wait", until: input.now + DAY / 4, checks, why: "Daily cap reached" };
  }
  if (prospect.lastAutomatedAt !== null && input.now - prospect.lastAutomatedAt < settings.limits.minSpacingMinutes * 60_000) {
    const until = prospect.lastAutomatedAt + settings.limits.minSpacingMinutes * 60_000;
    checks.push({ rule: "spacing", ok: false, why: "Too soon after the last automated message" });
    return { kind: "wait", until, checks, why: "Message spacing" };
  }
  pass("spacing", "Spaced from the last automated message");
  const zone = prospect.timeZone ?? settings.defaultTimeZone;
  if (!inWindow(input.now, zone, settings.window)) {
    checks.push({ rule: "window", ok: false, why: `Outside sending hours in ${zone}` });
    return { kind: "wait", until: nextWindow(input.now, zone, settings.window), checks, why: "Outside sending hours" };
  }
  pass("window", `Inside sending hours in ${zone}`);
  return { kind: "send", checks };
}

export const DEFAULT_SETTINGS = {
  senderName: "Malik at Selestial",
  signature: "Malik\nSelestial",
  tone: "Warm, direct and brief. Plain words. One question at a time. No hype.",
  defaultTimeZone: "America/Chicago",
  window: { startHour: 9, endHour: 19, days: [1, 2, 3, 4, 5, 6] },
  limits: { maxAutomatedPerContact: 8, minSpacingMinutes: 12 * 60, dailyAutomatedCap: 150, dailyAiBudgetCents: 500 },
  channels: { sms: true, email: true },
  automation: "dry_run" as const,
  aiReplies: true,
  escalation: { pricing: true, contract: true, unsupported: true, migration: true, dates: true, complaints: true },
  // GoHighLevel stopped being Selestial's own CRM on December 24, 2026: nothing is sent to it unless staff turn the sync back on.
  ghl: "retired" as const,
};

export function normalEmail(value: string | null | undefined): string | null {
  const text = value?.trim().toLowerCase() ?? "";
  return /^[^\s@<>"]+@[^\s@<>"]+\.[a-z]{2,}$/.test(text) ? text : null;
}

/** +E.164 for a US/CA or international number; extensions dropped. */
export function normalPhone(value: string | null | undefined): string | null {
  if (!value) return null;
  const number = value.replace(/\s*(?:,|;)?\s*(?:ext\.?|extension|x|#)\s*\d{1,6}\s*$/i, "");
  const digits = number.replace(/[^\d]/g, "");
  if (digits.length < 10 || digits.length > 15) return null;
  return `+${digits.length === 10 ? `1${digits}` : digits}`;
}
