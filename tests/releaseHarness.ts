/**
 * Product news driven the way production drives it: HQ staff, a clock moved in steps with the worker's own tick, a stand-in
 * for the public changelog page, and the email service's test double. Every note, company and person here is made up. Notes
 * are put into the changelog's list for one test and taken out again.
 */
import { vi } from "vitest";

import { api, internal } from "../convex/_generated/api";
import type { Doc, Id } from "../convex/_generated/dataModel";
import { CHANGELOG, type ChangelogEntry } from "../convex/lib/docs/changelog";
import { entryRevision } from "../convex/lib/docs/releaseNotes";
import { mockEmailOutbox } from "../convex/lib/email/provider";
import type { ProductFrequency } from "../convex/lib/notify/schema";
import { person, readyForGrowthEmail, start, type T } from "./harness";

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;
/** Tuesday 5 January 2027, 9:00 in New York. */
export const TUESDAY_9AM = Date.UTC(2027, 0, 5, 14, 0);
export const DOCS = "https://docs.example.test";
export const APP = "https://app.example.test";

const ENV: Record<string, string> = {
  EMAIL_PROVIDER: "mock",
  RELEASE_EMAILS: "on",
  ACTION_LINK_SECRET: "test-action-link-secret-0123456789abcdef",
  CONVEX_SITE_URL: "https://backend.example.test",
  DOCS_ORIGIN: DOCS,
  APP_ORIGIN: APP,
  SITE_ORIGIN: "https://www.example.test",
  PUBLIC_FORM_SECRET: "test-form-secret",
};
const real = [...CHANGELOG];

/** What the public site shows: the changelog page's notes, and any address that is broken. */
export const site = { notes: new Map<string, string>(), broken: new Set<string>(), down: false, asked: [] as string[] };

export function releaseEnv(at = TUESDAY_9AM) {
  vi.useFakeTimers();
  vi.setSystemTime(at);
  const before = Object.fromEntries(Object.keys(ENV).map((name) => [name, process.env[name]]));
  Object.assign(process.env, ENV);
  mockEmailOutbox.length = 0;
  site.notes.clear();
  site.broken.clear();
  site.down = false;
  site.asked.length = 0;
  vi.stubGlobal("fetch", async (input: unknown) => {
    const url = String(input);
    site.asked.push(url);
    if (site.down) throw new Error("connection refused");
    if ([...site.broken].some((path) => url.endsWith(path))) return new Response("gone", { status: 404 });
    if (url === `${DOCS}/changelog`) return new Response(`<ol>${[...site.notes].map(([id, revision]) => `<li id="${id}" data-revision="${revision}" class="x">note</li>`).join("")}</ol>`);
    if (url.startsWith(DOCS) || url.startsWith(APP) || url.startsWith(ENV.SITE_ORIGIN)) return new Response("ok");
    throw new Error(`Unexpected request in a test: ${url}`);
  });
  return () => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    CHANGELOG.splice(0, CHANGELOG.length, ...real);
    for (const [name, value] of Object.entries(before)) if (value === undefined) delete process.env[name];
      else process.env[name] = value;
  };
}

export const note = (id: string, extra: Partial<ChangelogEntry> = {}): ChangelogEntry => ({ id, date: "2027-01-05", audience: "product", title: `Sample ${id}`, body: `What ${id} lets a person do, and where to find it.`, links: [], category: "new", area: "account", major: true, ...extra });

/** Ships notes: into this release's list, and onto the public page. Either half can be left out. */
export function ship(entries: ChangelogEntry[], where: { release?: boolean; page?: boolean } = {}) {
  for (const entry of entries) {
    const at = CHANGELOG.findIndex((row) => row.id === entry.id);
    if (where.release !== false) {
      if (at >= 0) CHANGELOG[at] = entry;
      else CHANGELOG.unshift(entry);
    }
    if (where.page !== false) site.notes.set(entry.id, entryRevision(entry));
  }
}
/** Takes a note back, as a rollback would. */
export function rollBack(id: string) {
  site.notes.delete(id);
  const at = CHANGELOG.findIndex((row) => row.id === id);
  if (at >= 0) CHANGELOG.splice(at, 1);
}

type Plan = "essentials" | "operate" | "expand" | "recruiter";
type Prefs = { product?: boolean; frequency?: ProductFrequency; developers?: boolean };

export async function world() {
  const t = start();
  await readyForGrowthEmail(t);
  const staff = async (subject: string, role: "admin" | "support" | "growth", fva = [1, 1]) => {
    await t.run((ctx) => ctx.db.insert("staff", { userId: subject, email: `${subject}@example.com`, name: subject, role, status: "active", addedAt: 0, addedBy: "console" }));
    return t.withIdentity(person(subject, { fva }));
  };
  const hq = await staff("ada", "admin");
  const company = (name: string, plan: Plan | null = "operate", extra: Partial<Doc<"companies">> = {}) =>
    t.run((ctx) => ctx.db.insert("companies", { name, timezone: "America/Chicago", pausedAgents: [], createdBy: "x", createdAt: 0, ...(plan ? { plan } : {}), ...extra } as never) as Promise<Id<"companies">>);
  /** Someone in a company. Product news on by default, weekly; `null` means they never chose anything. */
  const member = async (companyId: Id<"companies">, email: string, prefs: Prefs | null = {}, extra: Partial<Doc<"members">> = {}) => {
    const id = await t.run((ctx) => ctx.db.insert("members", { companyId, email, name: email, role: "owner", status: "active", createdAt: 0, ...extra } as never) as Promise<Id<"members">>);
    if (prefs) await t.run((ctx) => ctx.db.insert("notificationPreferences", { companyId, memberId: id, email: [{ category: "product", on: prefs.product ?? true, at: 0, via: "settings" }], productNews: { frequency: prefs.frequency ?? "weekly", developers: prefs.developers ?? false, at: 0 }, updatedAt: 0 }));
    return id;
  };
  /** Turns sending on the way an admin does. */
  const open = () => hq.mutation(api.releases.setSending, { on: true, confirm: "SEND" });
  const edition = (id: Id<"releaseEditions">) => t.run(async (ctx) => (await ctx.db.get(id))!);
  const rows = () => t.run((ctx) => ctx.db.query("releaseDeliveries").collect());
  /** A new edition with these notes, exactly as HQ makes one. */
  const draft = async (ids: string[], kind: "announcement" | "weekly" | "monthly" = "announcement", audience: "product" | "developers" = "product") => hq.mutation(api.releases.create, { kind, audience, entryIds: ids });
  /** A service notice about one note, for the Owners of affected companies. */
  const service = async (id: string, condition: "instant_form_default_payment" | null = "instant_form_default_payment") => {
    const editionId = await hq.mutation(api.releases.create, { kind: "announcement", audience: "product", reach: "affected", entryIds: [id] });
    const row = await edition(editionId);
    await hq.mutation(api.releases.save, { editionId, revision: row.revision, subject: "", preheader: "", intro: "", items: row.items.map((item) => ({ ...item, rule: { agents: [], fullPlan: true, roles: ["owner" as const], ...(condition ? { condition } : {}) } })) });
    return editionId;
  };
  const approve = async (id: Id<"releaseEditions">, mode: "publish_only" | "send_when_live" | "schedule" = "send_when_live", sendAt?: number, as = hq) => {
    const { revision } = await edition(id);
    const eligible = mode === "publish_only" ? 0 : ((await hq.query(api.releases.audience, { editionId: id }))?.eligible ?? 0);
    return as.mutation(api.releases.approve, { editionId: id, revision, mode, eligible, ...(sendAt ? { sendAt } : {}) });
  };
  return { t, hq, staff, company, member, open, edition, rows, draft, service, approve };
}
export type World = Awaited<ReturnType<typeof world>>;

/** Runs what is due now, and what that schedules. */
export async function flush(t: T) {
  for (let i = 0; i < 12; i += 1) {
    vi.advanceTimersByTime(700);
    await t.finishInProgressScheduledFunctions();
  }
}

/** Moves the clock to `at`, ticking as the cron does. Long waits take bigger steps until the last hour. */
export async function until(t: T, at: number) {
  await flush(t);
  while (Date.now() < at) {
    const left = at - Date.now();
    vi.advanceTimersByTime(Math.min(left > 3 * HOUR ? 2 * HOUR : 5 * MINUTE, left));
    await t.finishInProgressScheduledFunctions();
    await t.mutation(internal.releaseWorker.tick, {});
    await flush(t);
  }
}
export const wait = (t: T, ms: number) => until(t, Date.now() + ms);

/** What reached the email service, one row for each message it would really send: it answers a repeated key without sending again. */
export function sent() {
  const byKey = new Map<string, (typeof mockEmailOutbox)[number]>();
  for (const mail of mockEmailOutbox) if (mail.result === "accepted" && !byKey.has(mail.idempotencyKey)) byKey.set(mail.idempotencyKey, mail);
  return [...byKey.values()];
}
export const sentTo = () => sent().map((mail) => mail.to).sort();

/** The email service's report about one address, as its webhook would bring it. */
export async function report(w: World, address: string, outcome: "delivered" | "bounced" | "complained" | "failed" | "suppressed", eventId = `${outcome}-${address}`) {
  const row = (await w.rows()).find((entry) => entry.address === address)!;
  return w.t.mutation(internal.messaging.receipt, { provider: "mock", eventId, providerMessageId: row.providerMessageId ?? `mock-${row.idempotencyKey}`, outcome });
}
