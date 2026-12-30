/**
 * The card hold test on Selestial's own development backend (docs/finance/payment-protection.md, "Rollout"): the deployed code on
 * Convex's own service, with Stripe's test mode and Square's Sandbox behind it. It talks to that one deployment and refuses any
 * other. Everything it makes belongs to made-up companies of its own.
 */
import { ConvexHttpClient } from "convex/browser";
import { getFunctionName, type FunctionReference, type FunctionReturnType } from "convex/server";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { api, internal } from "../../convex/_generated/api";
import { pendingBinding } from "../../convex/financeSquare";
import type { Id } from "../../convex/_generated/dataModel";
import type { Definition } from "../../convex/lib/booking/definition";
import type { PaymentPolicy } from "../../convex/lib/booking/schema";
import { tokenFor } from "../../convex/lib/dispatch/links";
import { hashToken, randomToken, seal } from "../../convex/lib/recruiter/secrets";
import { IN_TURN_MS } from "../../src/lib/app/turned-away";
import { flatSpec } from "../offerHarness";
import { HOLD, QUARTER } from "../protectionHarness";

/**
 * Or Convex's own backend on this machine (`CONVEX_AGENT_MODE=anonymous npx convex dev`), for work that shouldn't disturb the
 * others on development: HOLDS_LOCAL names the folder it runs in.
 */
const LOCAL = process.env.HOLDS_LOCAL;
const KEY = LOCAL ? (JSON.parse(readFileSync(path.join(LOCAL, ".convex/local/default/config.json"), "utf8")) as { adminKey: string }).adminKey : (process.env.CONVEX_DEV_DEPLOY_KEY ?? "");
const NAME = "terrific-avocet-835";
export const ready = Boolean(LOCAL) || KEY.startsWith(`dev:${NAME}|`);
export const URL_ = LOCAL ? "http://127.0.0.1:3210" : `https://${NAME}.convex.cloud`;
export const OWNER = "holds-test-owner";
export const RUN = process.env.HOLDS_RUN ?? `h${Date.now().toString(36)}`;

type Any = Record<string, unknown>;
export type Client = { query: <F extends FunctionReference<"query", "public" | "internal">>(f: F, a?: Any) => Promise<FunctionReturnType<F>>; mutation: <F extends FunctionReference<"mutation", "public" | "internal">>(f: F, a?: Any) => Promise<FunctionReturnType<F>>; action: <F extends FunctionReference<"action", "public" | "internal">>(f: F, a?: Any) => Promise<FunctionReturnType<F>> };
function client(as?: string | true): Client {
  if (!ready) throw new Error("CONVEX_DEV_DEPLOY_KEY isn't the development deployment's.");
  const c = new ConvexHttpClient(URL_, { logger: false }) as unknown as Client & { setAdminAuth: (key: string, who?: Any) => void };
  if (as) c.setAdminAuth(KEY, as === true ? undefined : { subject: as, issuer: "https://holds-test.example", tokenIdentifier: `https://holds-test.example|${as}`, email: `${as}@example.com`, emailVerified: true, name: "Olive Owner" });
  return c;
}
/** How often the deployment gave up on a customer's press because others changed the same records, by step. The press is made again. */
export const busy: Record<string, number> = {};
/** As the page does when a time is chosen. */
const AGAIN = IN_TURN_MS;
export function anyone(): Client {
  const c = client();
  const again = async <R>(f: unknown, run: () => Promise<R>): Promise<R> => {
    for (let i = 0; ; i += 1) {
      try {
        return await run();
      } catch (e) {
        if (!/OptimisticConcurrencyControlFailure/.test(String((e as Error).message)) || i >= AGAIN.length) throw e;
        const name = getFunctionName(f as never);
        busy[name] = (busy[name] ?? 0) + 1;
        await new Promise((r) => setTimeout(r, AGAIN[i]! * (0.75 + Math.random() * 0.5)));
      }
    }
  };
  return { query: (f, a) => c.query(f, a), action: (f, a) => c.action(f, a), mutation: (f, a) => again(f, () => c.mutation(f, a)) };
}
/** The deployment's own console: for its internal steps, and for reading what they wrote. */
export const host = () => client(true);
export const owner = () => client(OWNER);

/** The Convex tool, against this deployment only. Answers with what it printed. */
export function tool(args: string[], input?: string): Promise<string> {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(CONVEX_|VITEST)/.test(name)));
  return new Promise((resolve, reject) => {
    const run = spawn("npx", ["convex", ...args], { ...(LOCAL ? { cwd: LOCAL } : {}), env: { ...env, ...(LOCAL ? { CONVEX_AGENT_MODE: "anonymous" } : { CONVEX_DEPLOY_KEY: KEY }) } as unknown as NodeJS.ProcessEnv });
    let out = "", bad = "";
    run.stdout.on("data", (d) => (out += d));
    run.stderr.on("data", (d) => (bad += d));
    run.on("close", (code) => (code === 0 ? resolve(out) : reject(new Error(`${args[0]}: ${bad.slice(-400)}`))));
    if (input) run.stdin.write(input);
    run.stdin.end();
  });
}
/** Adds rows of this run's own to a table. Never replaces one. */
export async function append(table: string, rows: object[]) {
  const file = path.join(mkdtempSync(path.join(tmpdir(), "holds-")), `${table}.jsonl`);
  writeFileSync(file, rows.map((row) => JSON.stringify(row)).join("\n") + "\n");
  await tool(["import", "--table", table, "--append", file, "--yes"]);
}

/** Reads the deployment's records, by the same read-only route as `convex run --inline-query`. */
export async function read<R>(source: string): Promise<R> {
  if (!ready) throw new Error("CONVEX_DEV_DEPLOY_KEY isn't the development deployment's.");
  const code = `import { query, internalQuery } from "convex:/_system/repl/wrappers.js";\nexport default query({ handler: async (ctx) => { ${source} } });`;
  for (let i = 0; ; i += 1) {
    const answer = await fetch(`${URL_}/api/run_test_function`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Convex ${KEY}`, "Convex-Client": "npm-cli-1.0.0" }, body: JSON.stringify({ adminKey: KEY, args: {}, bundle: { path: "testQuery.js", source: code }, format: "convex_encoded_json" }) });
    const got = (await answer.json().catch(() => null)) as { status?: string; value?: unknown; errorMessage?: string } | null;
    if (got?.status === "success") return (got.value ?? null) as R;
    if (i >= 3) throw new Error(`read: ${answer.status} ${got?.errorMessage?.slice(0, 200) ?? ""}`);
    await new Promise((r) => setTimeout(r, 500 * (i + 1)));
  }
}

export const words = (e: unknown) => {
  const data = (e as { data?: unknown }).data;
  return (typeof (data as { message?: string })?.message === "string" ? (data as { message: string }).message : typeof data === "string" ? data : String((e as Error)?.message ?? e)).slice(0, 300);
};
export async function until<R>(what: string, look: () => Promise<R | null | undefined | false>, ms = 60_000, every = 500): Promise<R> {
  const end = Date.now() + ms;
  for (;;) {
    const got = await look();
    if (got) return got;
    if (Date.now() > end) throw new Error(`Waited ${ms / 1000} s for ${what}.`);
    await new Promise((r) => setTimeout(r, every));
  }
}

export type Shop = { companyId: Id<"companies">; experienceId: Id<"bookingExperiences">; serviceKey: string; handle: string; slug: string; cleaners: Id<"cleaners">[] };
const notice = { required: false, note: "" };

/** Made-up cleaners who work around the clock. */
export async function hire(companyId: Id<"companies">, cleaners: number): Promise<Id<"cleaners">[]> {
  const as = owner();
  const ids: Id<"cleaners">[] = [];
  for (let i = 0; i < cleaners; i += 5) {
    ids.push(...(await Promise.all(Array.from({ length: Math.min(5, cleaners - i) }, async (_, n) => {
      const cleanerId = await as.mutation(api.cleaners.create, { companyId, name: `Cleaner ${i + n + 1}`, engagement: "contractor", skills: [], serviceAreas: ["02108"] });
      await as.mutation(api.cleaners.setStatus, { companyId, cleanerId, status: "ready" });
      await as.mutation(api.availability.setWeek, { companyId, cleanerId, windows: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, startMinute: 0, endMinute: 24 * 60 })) });
      await as.mutation(api.cleaners.setPay, { companyId, cleanerId, pay: { kind: "share", shareBps: 5000 } });
      return cleanerId;
    }))));
  }
  return ids;
}

/** A company that sells one $300 visit, today included, with a $75 deposit and the rest held. */
export async function shop(name: string, cleaners: number, policy: PaymentPolicy = { ...QUARTER, hold: HOLD }): Promise<Shop> {
  const as = owner();
  const terms = await anyone().query(api.agreements.currentTerms, {});
  const handle = `holds-${RUN}-${name}`.toLowerCase().slice(0, 40);
  const companyId = await as.mutation(api.companies.create, { name: `Holds test ${RUN} ${name}`, timezone: "America/Los_Angeles", acceptTerms: terms!.documentId, setupKey: handle });
  const spec = flatSpec({ pricing: { method: "fixed", amountCents: 30000, laborMinutes: 60 } } as never);
  const { serviceId } = await as.mutation(api.services.startDraft, { companyId, category: spec.category, spec, origin: "manual" });
  const { changeId } = await as.mutation(api.services.submit, { companyId, serviceId, expectedRevision: 1, reason: "Launch.", customerNotice: notice, contractReview: notice });
  const change = await as.query(api.services.change, { companyId, changeId });
  await as.mutation(api.services.approve, { companyId, changeId, hash: change.hash, publish: true });
  const serviceKey = (await as.query(api.services.catalog, { companyId })).services.find((s: { id: string }) => s.id === serviceId)!.key as string;
  const ids = await hire(companyId, cleaners);
  await rules({ companyId }, {
    handle, profile: { displayName: `Holds test ${name}`, phone: "(617) 555-0100", email: `hello@${handle}.example`, brandColor: "#1f5fbf", accentColor: "#1f5fbf" },
    scheduling: { mode: "capacity", noticeHours: 0, horizonDays: 30, slotMinutes: 60, holdMinutes: 15, defaultWindowMinutes: 60 }, paymentPolicies: [policy],
  });
  const area = await as.query(api.coverage.view, { companyId });
  await as.mutation(api.coverage.save, { companyId, expectedRevision: area.revision, serviceAreas: ["02108"], excludedAreas: [], radii: [] });
  const experienceId = await as.mutation(api.bookingExperiences.create, { companyId, kind: "residential", name: "Home cleaning" });
  const got = await as.query(api.bookingExperiences.get, { companyId, experienceId });
  const definition = structuredClone(got.draft) as Definition;
  definition.behavior.paymentPolicyId = policy.id;
  definition.behavior.detailsTiming = "before_payment";
  await as.mutation(api.bookingExperiences.saveDraft, { companyId, experienceId, expectedRevision: got.experience.draftRevision, definition });
  return { companyId, experienceId, serviceKey, handle, slug: got.experience.slug, cleaners: ids };
}

export async function rules(c: Pick<Shop, "companyId">, patch: Any) {
  const now = await owner().query(api.bookingExperiences.rules, { companyId: c.companyId });
  const profile = Object.fromEntries(Object.entries(now.profile).filter(([name, value]) => name !== "logoUrl" && value !== undefined));
  await owner().mutation(api.bookingExperiences.saveRules, { companyId: c.companyId, expectedRevision: now.revision, handle: now.handle ?? undefined, profile, scheduling: now.scheduling, paymentPolicies: now.paymentPolicies, agreements: now.agreements, ...patch });
}
export async function publish(c: Shop) {
  const got = await owner().query(api.bookingExperiences.get, { companyId: c.companyId, experienceId: c.experienceId });
  await owner().mutation(api.bookingExperiences.publish, { companyId: c.companyId, experienceId: c.experienceId, expectedRevision: got.experience.draftRevision });
}

// ── Stripe's test mode, asked apart from the app ─────────────────────────────────────────────

type Intent = { id: string; status: string; amount: number; amount_received: number; amount_capturable: number; livemode: boolean };
export async function stripe<R>(method: string, path: string, account: string, params: Record<string, string> = {}): Promise<R> {
  const form = new URLSearchParams(params).toString();
  for (let i = 0; ; i += 1) {
    const answer = await fetch(`https://api.stripe.com${path}${method === "GET" && form ? `?${form}` : ""}`, { method, headers: { Authorization: "Bearer sk_test_added_by_the_proxy", "Stripe-Account": account, ...(method === "POST" ? { "Content-Type": "application/x-www-form-urlencoded" } : {}) }, ...(method === "POST" ? { body: form } : {}) });
    if (answer.status === 429 && i < 6) { await new Promise((r) => setTimeout(r, 1000 * (i + 1))); continue; }
    const body = (await answer.json()) as Any;
    delete body.client_secret;
    return body as R;
  }
}
/** One hold at the provider, in Stripe's words. `account` is "square" for a company on Square. */
export async function intent(account: string, id: string): Promise<Intent> {
  if (account !== "square") return stripe<Intent>("GET", `/v1/payment_intents/${id}`, account);
  const { payment: p } = await square<{ payment: { id: string; status: string; amount_money: { amount: number } } }>("GET", `/v2/payments/${id}`);
  const amount = p.amount_money.amount;
  return { id, amount, livemode: false, status: p.status === "APPROVED" ? "requires_capture" : p.status === "COMPLETED" ? "succeeded" : "canceled", amount_capturable: p.status === "APPROVED" ? amount : 0, amount_received: p.status === "COMPLETED" ? amount : 0 };
}

// ── A customer, a cleaner and the Owner ──────────────────────────────────────────────────

type Hold = { _id: Id<"paymentHolds">; state: string; intentId?: string; attempts: number; checkedAt?: number; capturableCents?: number; capturedCents?: number; jobId: Id<"jobs">; invoiceId: Id<"invoices">; refusal?: string; problem?: string };
type Invoice = { status: string; totals: { totalCents: number; paidCents: number; balanceCents: number; processingCents: number } };
let formSecret: string | undefined;
/** What the site proves itself with when somebody starts to book. Kept in memory, never written or shown. */
export const siteSecret = async () => (formSecret ??= (await tool(["env", "get", "PUBLIC_FORM_SECRET"])).trim());

/** Runs these at most `most` at a time, and answers with what each gave or why it failed. */
export async function each<A, R>(items: A[], most: number, run: (item: A, index: number) => Promise<R>): Promise<({ ok: true; value: R } | { ok: false; why: string })[]> {
  const out: ({ ok: true; value: R } | { ok: false; why: string })[] = [];
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(most, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await run(items[i]!, i).then((value) => ({ ok: true as const, value }), (e) => ({ ok: false as const, why: words(e) }));
    }
  }));
  return out;
}
export const spread = (ms: number[]) => { const s = [...ms].sort((a, b) => a - b); const at = (p: number) => s[Math.min(s.length - 1, Math.ceil(p * s.length) - 1)] ?? 0; return `p50 ${at(0.5)} ms, p95 ${at(0.95)} ms, longest ${s.at(-1) ?? 0} ms (${s.length})`; };

export type Booking = Awaited<ReturnType<typeof book>>;
/** Books the next visit there is, the way the page does, and pays the deposit with one of Stripe's test cards. */
export async function book(c: Shop, account: string, name: string, card = account === "square" ? "cnon:card-nonce-ok" : "pm_card_visa", day = 0, atOnce?: (holdId: Id<"paymentHolds">) => Promise<unknown>, near?: number) {
  const them = anyone();
  const startedAt = Date.now();
  const started = await them.mutation(api.bookingPublic.start, { secret: await siteSecret(), handle: c.handle, slug: c.slug, postalCode: "02108", attribution: { source: "", medium: "", campaign: "", referrer: "", landing: "/b" }, visitorKey: `visitor-${RUN}-${name}` });
  if (!started.token) throw new Error(`start: ${started.refused}`);
  const token = started.token as string;
  const see = async () => { const view = await them.query(api.bookingSessions.view, { token }); if (view.ended) throw new Error("ended"); return view; };
  await them.mutation(api.bookingSessions.setContact, { token, firstName: "Dana", lastName: `Test ${name}`, email: `${RUN}-${name}@example.com`, phone: `(617) 555-${String(1000 + (Math.abs([...name].reduce((n, x) => n * 31 + x.charCodeAt(0), 7)) % 9000))}`, textOk: false });
  await them.mutation(api.bookingSessions.setHome, { token, bedrooms: 2, bathrooms: 1, halfBaths: 0 });
  await them.mutation(api.bookingSessions.selectService, { token, serviceKey: c.serviceKey, addOns: [], answers: {} });
  // The first time that is still free when it is pressed: somebody else may take one meanwhile.
  let taken = "";
  for (let i = 0; i < 6; i += 1) {
    const days = (await them.query(api.bookingSessions.days, { token }))!.days.filter((d: { available: boolean }) => d.available);
    if (near) {
      // The first time at or after this moment.
      const date = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(new Date(near));
      const at = (await them.query(api.bookingSessions.slots, { token, date }))!.find((x: { available: boolean; startsAt: number }) => x.available && x.startsAt >= near);
      if (!at) throw new Error("no time near that moment");
      await them.mutation(api.bookingSessions.chooseTime, { token, startsAt: at.startsAt });
      break;
    }
    const slots = (await them.query(api.bookingSessions.slots, { token, date: days[day]!.date }))!.filter((x: { available: boolean }) => x.available);
    if (!slots.length) { taken = "no time is free"; continue; }
    const chosen = (await them.mutation(api.bookingSessions.chooseTime, { token, startsAt: slots[0]!.startsAt })) as { ok?: boolean; why?: string };
    taken = chosen.ok === false ? (chosen.why ?? "taken") : "";
    if (!taken) break;
  }
  if (taken) throw new Error(`time: ${taken}`);
  const { quote } = await see();
  const accepted = await them.mutation(api.bookingSessions.acceptQuote, { token, inputHash: quote!.inputHash, grandTotalCents: quote!.grandTotalCents!, dueNowCents: quote!.dueNowCents });
  if (!("ok" in accepted) || !accepted.ok) throw new Error(`price: ${JSON.stringify(accepted).slice(0, 200)}`);
  await them.mutation(api.bookingSessions.setDetails, { token, address: { line1: `${Math.abs([...name].reduce((n, x) => n * 31 + x.charCodeAt(0), 7)) % 900 + 1} Beacon St`, city: "Boston", region: "MA", postalCode: "02108" }, answers: { pets: "No pets", access: "Key under the mat" } });
  const offer = (await see()).hold;
  if (!offer) throw new Error("no hold is offered");
  await them.mutation(api.bookingSessions.agreeHold, { token, allow: true, hash: offer.hash });
  let paidAt: number;
  let find: string;
  if ((await see()).quote!.dueNowCents === 0) {
    // Nothing today: the card is saved on its own form.
    await saveCard(account, card, (clientKey) => them.mutation(api.bookingSessions.startCardForm, { token, clientKey }), (formId) => them.mutation(api.bookingSessions.cardReturned, { token, formId }), `${RUN}-${name}`);
    paidAt = Date.now();
    find = `const i = (await ctx.db.query("bookingSessions").withIndex("by_company_created", q => q.eq("companyId", "${c.companyId}")).order("desc").take(60)).find(x => x.contact?.email === "${RUN}-${name}@example.com")?.invoiceId;`;
  } else {
    const pay = await them.mutation(api.bookingSessions.startPayment, { token, clientKey: `dev-${RUN}-${name}-0001`, returnTo: `https://sandbox.selestial.io/b/${c.handle}/${c.slug}` });
    if (!("paymentId" in pay)) throw new Error(`pay: ${pay.refused}`);
    if (card.startsWith("cnon:")) {
      const attempt = () => them.query(api.bookingSessions.paymentAttempt, { token, paymentId: pay.paymentId });
      await until("Square's form", async () => (await attempt())?.squareForm, 60_000, 400);
      await them.mutation(api.bookingSessions.paySquareCard, { token, paymentId: pay.paymentId, source: card });
      const problem = await until("Square's answer", async () => ((await see()).status === "confirmed" ? "none" : ((await attempt())?.problem ?? null)), 90_000, 300);
      if (problem !== "none") throw new Error(`card: ${problem}`);
    } else {
    const pi = await until("Stripe's payment", () => read<string | null>(`return (await ctx.db.get("${pay.paymentId}"))?.stripe?.paymentIntentId ?? null;`), 60_000, 1000);
    const paid = await stripe<Intent & { error?: { code?: string } }>("POST", `/v1/payment_intents/${pi}/confirm`, account, { payment_method: card, return_url: "https://sandbox.selestial.io/" });
    if (paid.status !== "succeeded") throw new Error(`card: ${paid.error?.code ?? paid.status}`);
    }
    paidAt = Date.now();
    if (!card.startsWith("cnon:")) await them.mutation(api.bookingSessions.paymentReturned, { token, paymentId: pay.paymentId });
    find = `const i = (await ctx.db.get("${pay.paymentId}")).invoiceId;`;
  }
  await until("the booking", async () => (await see()).status === "confirmed", 240_000, 300);
  const confirmedAt = Date.now();
  const row = await until("the hold's record", () => read<Hold | null>(`const s = await ctx.db.query("paymentHolds").withIndex("by_company_state", q => q.eq("companyId", "${c.companyId}")).collect(); ${find} return s.find(h => h.invoiceId === i) ?? null;`), 30_000, 200);
  await atOnce?.(row._id);
  return {
    token, paidAt, confirmedAt, startedAt, jobId: row.jobId, invoiceId: row.invoiceId, holdId: row._id, see,
    hold: (wait: (h: Hold) => boolean, ms = 90_000) => until(`the hold (${name})`, async () => { const h = await read<Hold>(`return await ctx.db.get("${row._id}");`); return wait(h) ? h : null; }, ms, 1000),
    invoice: () => read<Invoice>(`return await ctx.db.get("${row.invoiceId}");`),
  };
}

/** Saves one of Stripe's test cards on a card form the app opened, the way Stripe's own form does. */
export async function saveCard(account: string, card: string, open: (clientKey: string) => Promise<unknown>, back: (formId: Id<"cardForms">) => Promise<unknown>, name: string) {
  const opened = (await open(`dev-${name}-${Date.now()}`)) as { formId?: Id<"cardForms">; refused?: string };
  if (!opened.formId) throw new Error(`card form: ${opened.refused}`);
  const id = await until("Stripe's card form", () => read<string | null>(`return (await ctx.db.get("${opened.formId}"))?.intentId ?? null;`), 60_000, 500);
  const saved = await stripe<{ status?: string; error?: { code?: string } }>("POST", `/v1/${id.startsWith("pi_") ? "payment" : "setup"}_intents/${id}/confirm`, account, { payment_method: card, return_url: "https://sandbox.selestial.io/" });
  // A hold being approved with another card is reserved there and then.
  if (!["succeeded", "requires_capture"].includes(saved.status ?? "")) throw new Error(`saving the card: ${saved.error?.code ?? saved.status}`);
  await back(opened.formId);
}

/** The office gives it to a cleaner, who says yes; the cleaner checks in and reports it done on their own job link. */
export async function work(c: Shop, b: { jobId: Id<"jobs"> }, cleaner: number) {
  const { companyId } = c;
  const say = (step: string) => (e: unknown): never => { throw new Error(`${step}: ${words(e)}`); };
  const job = await owner().query(api.jobs.get, { companyId, jobId: b.jobId });
  const mine = (job.assignments as { _id: Id<"assignments">; status: string }[]).find((a) => ["offered", "accepted"].includes(a.status));
  const startsAt = await read<number>(`return (await ctx.db.get("${b.jobId}")).startsAt;`);
  let assignmentId = mine?._id;
  // The next cleaner who is free then: others may already be on a visit of this run.
  for (let i = 0; !assignmentId && i < c.cleaners.length; i += 1) {
    const cleanerId = c.cleaners[(cleaner + i) % c.cleaners.length]!;
    assignmentId = await owner().mutation(api.assignments.offer, { companyId, jobId: b.jobId, cleanerId, respondBy: startsAt > Date.now() + 5000 ? Math.min(Date.now() + 20 * 60_000, startsAt - 2000) : Date.now() + 5 * 60_000, payCents: 15000, allowTightSchedule: true }).catch((e) => (/overlaps/.test(words(e)) ? undefined : say("offer")(e)));
  }
  if (!assignmentId) throw new Error("offer: nobody is free");
  if (mine?.status !== "accepted") await owner().mutation(api.assignments.recordAnswer, { companyId, assignmentId, answer: "accepted" }).catch(say("answer"));
  // The job link the cleaner is texted. The made-up cleaner has no phone, so it is worked out here as the deployment does.
  const link = await until("the cleaner's job link", () => read<{ publicId: string } | null>(`return (await ctx.db.query("actionLinks").withIndex("by_company_assignment", q => q.eq("companyId", "${companyId}").eq("assignmentId", "${assignmentId}")).collect()).find(l => l.purpose === "job" && !l.revokedAt) ?? null;`), 30_000, 700);
  process.env.ACTION_LINK_SECRET ??= (await tool(["env", "get", "ACTION_LINK_SECRET"])).trim();
  const token = (await tokenFor(link))!;
  await anyone().mutation(api.links.checkInJob, { token }).catch(say("check in"));
  const items = await read<string[]>(`return (await ctx.db.query("checklistItems").withIndex("by_company_job", q => q.eq("companyId", "${companyId}").eq("jobId", "${b.jobId}")).collect()).filter(i => i.state !== "done").map(i => i._id);`);
  for (let i = 0; i < items.length; i += 5) await Promise.all(items.slice(i, i + 5).map((itemId) => anyone().mutation(api.links.setChecklistItem, { token, itemId, state: "done" }).catch(say("checklist"))));
  await anyone().mutation(api.links.submitJob, { token, incomplete: false }).catch(say("report"));
  return assignmentId;
}

// ── Square's Sandbox ─────────────────────────────────────────────────────────

/** Square's Sandbox, asked apart from the app. */
export async function square<R>(method: string, path: string, body?: object): Promise<R> {
  const answer = await fetch(`https://connect.squareupsandbox.com${path}`, { method, headers: { Authorization: "Bearer added-by-the-proxy", "Square-Version": "2026-11-18", "Content-Type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return (await answer.json()) as R;
}

/**
 * Connects a Square Sandbox seller through the app's own steps. The one step left out is a person signing in at Square: the
 * deployment's own Sandbox token stands where their answer would be, sealed as the callback seals it.
 */
export async function connectSquare(c: Shop): Promise<string> {
  const { companyId } = c;
  const [token, sealing] = await Promise.all(["SQUARE_ACCESS_TOKEN", "MAILBOX_TOKEN_KEY"].map(async (name) => (await tool(["env", "get", name])).trim()));
  process.env.MAILBOX_TOKEN_KEY = sealing;
  const location = (await square<{ locations: { id: string; merchant_id: string; status: string; currency: string; capabilities?: string[] }[] }>("GET", "/v2/locations")).locations.find((l) => l.status === "ACTIVE" && l.currency === "USD" && l.capabilities?.includes("CREDIT_CARD_PROCESSING"))!;
  const { url } = await owner().mutation(api.financeSquare.startConnect, { companyId });
  const asked = new URL(url);
  if (!/squareupsandbox/.test(asked.hostname)) throw new Error("This isn't Square's Sandbox.");
  const taken = await host().mutation(internal.financeSquare.takeState, { stateHash: await hashToken(asked.searchParams.get("state")!) });
  if (taken.kind !== "ok") throw new Error(`state: ${taken.kind}`);
  const confirm = await randomToken();
  const held = await host().mutation(internal.financeSquare.holdPending, {
    stateId: taken.stateId, merchantId: location.merchant_id, businessName: "Sandbox seller", country: "US",
    sealedAccessToken: (await seal(token!, pendingBinding(taken.stateId, "access")))!, sealedRefreshToken: (await seal("none", pendingBinding(taken.stateId, "refresh")))!,
    accessExpiresAt: Date.now() + 29 * 24 * 3_600_000, confirmHash: await hashToken(confirm),
  });
  if (!held) throw new Error("The connection wasn't kept.");
  await owner().mutation(api.financeSquare.confirmConnect, { companyId, token: confirm });
  await until("Square's locations", async () => ((await owner().query(api.financeSquare.status, { companyId })) as { locations?: { id: string }[] }).locations?.length, 40_000, 1000);
  await owner().mutation(api.financeSquare.chooseLocation, { companyId, locationId: location.id }).catch((e) => { if (!/already/i.test(words(e))) throw new Error(words(e)); });
  const preview = await owner().query(api.finance.providerPreview, { companyId, provider: "square" });
  await owner().mutation(api.finance.setPaymentProvider, { companyId, provider: "square", bindsTo: preview.bindsTo });
  return location.id;
}
