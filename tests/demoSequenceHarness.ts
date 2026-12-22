/**
 * The messages around a booked Selestial sales call, driven the way production drives them: Cal.com's signed webhook,
 * a clock moved in small steps with the five-minute sweep, and stand-ins for email, texts and the web. Everyone here is
 * made up; addresses are example.invalid and numbers are reserved for fiction.
 */
import { vi } from "vitest";

import { api, internal } from "../convex/_generated/api";
import type { Doc } from "../convex/_generated/dataModel";
import { signCalForTests } from "../convex/lib/demo/booking";
import { mockEmails, mockNotices } from "../convex/lib/messaging/email";
import { mockOutbox, resetMockProvider } from "../convex/lib/messaging/provider";
import { person, staffWith, start, type T } from "./harness";

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;
/** Tuesday 2 March 2027, 10:00 in New York and 9:00 in Chicago: inside every window. */
export const TUESDAY_10AM = Date.UTC(2027, 2, 2, 15, 0);

export const EVENT_TYPE = 9001;
export const ORGANIZER = { id: 501, username: "malik-example", name: "Malik", email: "host@example.invalid", timeZone: "America/Chicago" };
export const JORDAN = { name: "Jordan Ellis", email: "jordan@example.invalid", timeZone: "America/New_York" };
export const COMPANY = "Harbor Pine Cleaning";
export const JORDAN_MOBILE = "+15555550142";
export const DEMO_NUMBER = "+15555550199";
export const DEMO_PROFILE = "profile-demo-texts";
export const FORM_SECRET = "test-form-secret";
const CAL_SECRET = "cal-webhook-secret";

const ENV: Record<string, string> = {
  CAL_WEBHOOK_SECRET: CAL_SECRET,
  PUBLIC_FORM_SECRET: FORM_SECRET,
  EMAIL_PROVIDER: "mock",
  MESSAGING_PROVIDER: "mock",
  DEMO_CAL_EVENT_TYPE_IDS: String(EVENT_TYPE),
  DEMO_CAL_ORGANIZERS: `${ORGANIZER.id}`,
  DEMO_SEQUENCE_SENDING: "on",
  DEMO_SEQUENCE_TEST_INBOX: "inbox@example.invalid",
  DEMO_HOST_EMAIL: "",
};
const ALSO = ["DEMO_SMS_FROM", "DEMO_SMS_PROFILE_ID", "DEMO_SEQUENCE_TEST_HANDSET", "DEMO_FOUNDER_EMAIL_FROM", "DEMO_RESEARCH_SEARCH", "DEMO_CAL_FIELDS", "TELNYX_PUBLIC_KEY"];

/** A fake clock and stand-in providers. Returns what to undo. */
export function sequenceEnv(at = TUESDAY_10AM) {
  vi.useFakeTimers();
  vi.setSystemTime(at);
  Object.assign(process.env, ENV);
  mockEmails.length = 0;
  mockNotices.length = 0;
  resetMockProvider();
  return () => {
    vi.useRealTimers();
    for (const name of [...Object.keys(ENV), ...ALSO]) delete process.env[name];
  };
}

/** Runs what is due now, and what that schedules, without moving time noticeably. */
export async function flush(t: T) {
  for (let i = 0; i < 8; i += 1) {
    vi.advanceTimersByTime(1);
    await t.finishInProgressScheduledFunctions();
  }
}

/** Moves the clock to `at` in five-minute steps, sweeping at each as the cron does. */
export async function until(t: T, at: number) {
  await flush(t);
  while (Date.now() < at) {
    vi.advanceTimersByTime(Math.min(5 * MINUTE, at - Date.now()));
    await t.finishInProgressScheduledFunctions();
    await t.mutation(internal.demoSequence.sweep, {});
    vi.advanceTimersByTime(1);
    await t.finishInProgressScheduledFunctions();
  }
  await flush(t);
}
export const wait = (t: T, ms: number) => until(t, Date.now() + ms);

export type Answers = { company?: unknown; team?: unknown; tools?: unknown; interest?: unknown; phone?: unknown; more?: Record<string, unknown> };
const wrapped = (label: string, value: unknown) => ({ label, value, isHidden: false });

/** A booking as Cal.com reports it, with the live form's question keys. */
export function calBooking(uid: string, startAt: number, options: { who?: Partial<typeof JORDAN>; answers?: Answers; link?: string | null; eventTypeId?: number; organizer?: Record<string, unknown>; guests?: { name: string; email: string; timeZone: string }[]; extra?: Record<string, unknown> } = {}) {
  const who = { ...JORDAN, ...options.who };
  const a = options.answers ?? {};
  const pick = (name: keyof Answers, fallback: unknown) => (name in a ? a[name] : fallback);
  const responses: Record<string, unknown> = {
    name: wrapped("your_name", who.name),
    email: wrapped("email_address", who.email),
    "What-s-your-cleaning-company-called": wrapped("What's your cleaning company called?", pick("company", COMPANY)),
    "How-many-cleaners-currently-work-with-you": wrapped("How many cleaners currently work with you?", pick("team", "2–5")),
    "What-do-you-currently-use-to-manage-the-business": wrapped("What do you currently use to manage the business?", pick("tools", "Spreadsheets/texts")),
    "What-would-you-most-like-help-with": wrapped("What would you most like help with?", pick("interest", "Hiring cleaners")),
    attendeePhoneNumber: wrapped("phone_number", pick("phone", JORDAN_MOBILE)),
    ...a.more,
  };
  for (const key of Object.keys(responses)) if ((responses[key] as { value?: unknown }).value === undefined) delete responses[key];
  return {
    uid,
    bookingId: 1,
    status: "ACCEPTED",
    title: "Selestial — Built Around Your Cleaning Business",
    eventTypeId: options.eventTypeId ?? EVENT_TYPE,
    startTime: new Date(startAt).toISOString(),
    endTime: new Date(startAt + 30 * MINUTE).toISOString(),
    organizer: options.organizer ?? ORGANIZER,
    attendees: [who, ...(options.guests ?? [])],
    responses,
    location: "integrations:google:meet",
    metadata: options.link === null ? {} : { videoCallUrl: options.link ?? "https://meet.google.com/abc-defg-hij" },
    ...options.extra,
  };
}

let ticks = 0;
/** One delivery, as Cal.com sends it. Ask for the same body again to replay it. */
export function delivery(triggerEvent: string, payload: Record<string, unknown>, at = Date.now()) {
  ticks += 1;
  return JSON.stringify({ triggerEvent, createdAt: new Date(at + (ticks % 500)).toISOString(), payload });
}
export async function post(t: T, body: string, secret = CAL_SECRET) {
  const response = await t.fetch("/webhooks/cal", { method: "POST", headers: { "x-cal-signature-256": await signCalForTests(secret, body), "content-type": "application/json" }, body });
  await flush(t);
  return response.status;
}
export const cal = (t: T, trigger: string, payload: Record<string, unknown>) => post(t, delivery(trigger, payload));

const ADMIN = { subject: "demo-admin", email: "admin@example.invalid", name: "Ada Admin" };
export type Staff = ReturnType<T["withIdentity"]>;

type Owners = Doc<"demoSequenceSettings">["owners"];
export const ALL_OURS: Owners = { confirmation: "selestial", changes: "selestial", cancellation: "selestial", reminder_day: "selestial", join: "selestial" };

/** Staff turn follow-up on, as they would: owners first, then live for everyone, with replies seen working. */
export async function turnOn(t: T, options: { owners?: Partial<Owners>; mode?: "live" | "dry_run"; audience?: "test" | "everyone" } = {}): Promise<Staff> {
  await staffWith(t, ADMIN, ["records.destroy"]);
  const as = t.withIdentity(person(ADMIN.subject, { email: ADMIN.email, name: ADMIN.name, fva: [0, 0] }));
  await as.mutation(api.demoFollowUp.save, { owners: { ...ALL_OURS, ...options.owners }, calcomOff: true });
  await t.run(async (ctx) => {
    const row = (await ctx.db.query("demoSequenceSettings").first())!;
    await ctx.db.patch(row._id, { repliesVerifiedAt: Date.now() });
  });
  process.env.DEMO_HOST_EMAIL = "alerts@example.invalid";
  await as.mutation(api.demoFollowUp.setMode, { mode: options.mode ?? "live", audience: options.audience ?? "everyone" });
  // Host alerts are their own test; everywhere else only mail to the person who booked is of interest.
  process.env.DEMO_HOST_EMAIL = "";
  return as;
}

export async function on(options?: Parameters<typeof turnOn>[1]) {
  const t = start();
  return { t, as: await turnOn(t, options) };
}

export const steps = (t: T) => t.run((ctx) => ctx.db.query("demoSteps").collect());
export const chains = (t: T) => t.run((ctx) => ctx.db.query("demoChains").collect());
export const openTasks = async (t: T) => (await t.run((ctx) => ctx.db.query("demoTasks").collect())).filter((row) => row.doneAt === undefined).map((row) => row.title);
export const bookings = (t: T) => t.run((ctx) => ctx.db.query("demoBookings").collect());
export async function stepOf(t: T, kind: Doc<"demoSteps">["kind"], occurrence?: number) {
  const rows = (await steps(t)).filter((row) => row.kind === kind && (occurrence === undefined || row.occurrence === occurrence));
  return rows[rows.length - 1] ?? null;
}
/** What reached people: the accepted emails to one address, oldest first. */
export const mailTo = (to = JORDAN.email) => mockEmails.filter((row) => row.to === to && row.result === "accepted");
export const subjects = (to?: string) => mailTo(to).map((row) => row.subject);
export const texts = () => mockOutbox.filter((row) => row.from === DEMO_NUMBER && row.result === "accepted");

/** An email arriving at the booking's reply address. */
let mails = 0;
export async function emailReply(t: T, text: string, extra: Partial<{ from: string; subject: string; automatic: boolean; failedAuthentication: boolean; providerId: string; key: string }> = {}) {
  mails += 1;
  const key = extra.key ?? (await chains(t))[0].replyKey;
  const result = await t.mutation(internal.salesInbound.receive, { providerId: extra.providerId ?? `mail-${mails}`, from: extra.from ?? `Jordan <${JORDAN.email}>`, recipients: [`d-${key}@reply.selestial.test`], subject: extra.subject ?? "Re: your note", text, automatic: extra.automatic ?? false, failedAuthentication: extra.failedAuthentication ?? false, receivedAt: Date.now() });
  await flush(t);
  return result;
}
