/** Launch: a synthetic company that finished setup, and its approval, for the server tests and the browser journey. */
import { vi } from "vitest";

import { api, internal } from "../convex/_generated/api";
import type { Doc, Id } from "../convex/_generated/dataModel";
import type { Decisions } from "../convex/lib/launch/schema";
import { AUTHORIZE, type Authorize } from "../convex/lib/launch/schema";
import { company, type T } from "./harness";
import { billing } from "./setupBilling";

export type Owner = Awaited<ReturnType<typeof company>>;
export const SERVER_KEY = "launch-test-public-form-secret-0123456789";

/** A deployment with links, email and receiving set up, all with stand-ins. */
export function launchEnv() {
  vi.stubEnv("ACTION_LINK_SECRET", "test-only-secret-for-action-links-0123456789");
  vi.stubEnv("LINK_ORIGIN", "https://app.launch.test");
  vi.stubEnv("PUBLIC_FORM_SECRET", SERVER_KEY);
  vi.stubEnv("EMAIL_PROVIDER", "mock");
  vi.stubEnv("SALES_REPLY_DOMAIN", "reply.selestial.test");
  vi.stubEnv("RESEND_API_KEY", "re_test_only");
}

/** Opens every public page, and gives the receiving service's copy of an email. Anything else is refused. */
export function outside(options: { pages?: number | ((url: string) => number); emails?: Map<string, Record<string, unknown>> } = {}) {
  const asked: string[] = [];
  vi.stubGlobal("fetch", async (input: string | URL | Request) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    asked.push(url);
    if (url.startsWith("https://app.launch.test/")) { const status = typeof options.pages === "function" ? options.pages(url) : (options.pages ?? 200); return new Response("<!doctype html>", { status }); }
    const id = /api\.resend\.com\/emails\/receiving\/([\w-]+)$/.exec(url)?.[1];
    if (id && options.emails?.has(id)) return Response.json(options.emails.get(id));
    throw new Error(`The test reached for ${url}`);
  });
  return asked;
}

/** Runs everything due in the next `seconds`. */
export async function pass(t: T, seconds: number, step = 5) {
  for (let done = 0; done < seconds; done += step) {
    const before = Date.now();
    vi.advanceTimersByTime(step * 1000);
    // The cron's turn, every three minutes (convex/crons.ts).
    if (Math.floor(before / 180_000) !== Math.floor(Date.now() / 180_000)) await t.mutation(internal.launch.sweep, {});
    await t.finishInProgressScheduledFunctions();
  }
}

/** A cleaning company with a plan and its confirmed answers, as setup leaves them. No service exists yet. */
export async function ready(t: T, options: { subject?: string; name?: string; plan?: "operate" | "expand" | "essentials" | "recruiter"; categories?: string[]; workforce?: string[]; location?: string; costs?: boolean; color?: string } = {}): Promise<Owner> {
  const owner = await company(t, options.subject ?? "owner-a", options.name ?? "Harbor Home Cleaning");
  const { as, companyId } = owner;
  billing.seed(companyId, { plan: options.plan ?? "operate", grant: 1000, cardOnFile: true });
  await t.action(internal.billing.syncCompany, { companyId });
  const state = await as.query(api.setup.state, { companyId });
  await as.mutation(api.setup.save, {
    companyId, expectedRevision: state.setup?.revision ?? 0, step: "context", methods: ["manual"],
    facts: { "company.location": options.location ?? "Baltimore, MD", "services.categories": options.categories ?? ["residential", "commercial"], "workforce.arrangement": options.workforce ?? ["employees"], "contact.phone": "(410) 555-0100", "contact.email": "hello@harbor.example" },
  });
  if (options.costs !== false) await as.mutation(api.configure.saveCosts, { companyId, pay: { model: "hourly", hourlyCents: 2000, burdenPercent: 12 }, targetMarginPercent: 45, minimumJobCents: 12000, suppliesPerVisitCents: 800 });
  await as.mutation(api.configure.saveAvailability, { companyId, serviceAreas: ["21201", "21202", "21230"], hours: [1, 2, 3, 4, 5].map((weekday) => ({ weekday, startMinute: 480, endMinute: 1020 })) });
  return owner;
}

export const EVERYTHING = Object.fromEntries(AUTHORIZE.map((key) => [key, true])) as Record<Authorize, boolean>;

/** Fills in the review as an Owner would and saves it. */
export async function decide(owner: Owner, change: (d: Decisions) => void = () => undefined): Promise<Decisions> {
  const { as, companyId } = owner;
  const review = await as.query(api.launch.review, { companyId });
  const d = structuredClone(review.decisions) as Decisions;
  for (const service of review.services) if (service.needsChoice) d.prices[service.template] = "standard";
  for (const line of d.lines) d.hiring[line] = { ...d.hiring[line], mode: "opening", engagement: "employee", openings: 2, location: "Baltimore, MD" };
  d.goal = "recurring";
  d.workload = { residentialVisitsPerWeek: 20, commercialVisitsPerWeek: 5 };
  d.authorize = { ...EVERYTHING };
  change(d);
  await as.mutation(api.launch.save, { companyId, expectedRevision: review.revision, decisions: d });
  return d;
}

export async function approve(owner: Owner) {
  const { as, companyId } = owner;
  const review = await as.query(api.launch.review, { companyId });
  return as.mutation(api.launch.approve, { companyId, hash: review.hash });
}

export const items = async (t: T, companyId: Id<"companies">): Promise<Map<string, Doc<"launchItems">>> => new Map((await t.run((ctx) => ctx.db.query("launchItems").withIndex("by_company_key", (q) => q.eq("companyId", companyId)).collect())).map((row) => [row.key, row]));

/** Stands in for the drawing machine: marks each queued draft drawn, with a stored file. launchCreative.test.ts draws for real. */
export async function drawAll(t: T, companyId: Id<"companies">) {
  const rows = await t.run((ctx) => ctx.db.query("launchCreatives").withIndex("by_company_slot", (q) => q.eq("companyId", companyId)).collect());
  for (const row of rows.filter((item) => item.status !== "ready")) {
    const video = row.slot.startsWith("video");
    const storageId = await t.run((ctx) => ctx.storage.store(new Blob(["drawn"], { type: video ? "video/mp4" : "image/png" })));
    await t.mutation(internal.launchCreative.done, { creativeId: row._id, ticket: row.ticket, storageId, contentType: video ? "video/mp4" : "image/png", file: video ? { width: 1080, height: 1920, seconds: 15, frames: 360, bytes: 5 } : { width: 1080, height: 1350, bytes: 5 } });
  }
}
