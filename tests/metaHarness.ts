/**
 * A stand-in for Meta that remembers (tests only). Reads of the fictional Baltimore company come from the sandbox's simulator
 * (convex/lib/marketing/metaSimulator.ts); this adds what tests need on top: leads a test writes, a Page's subscription that turns on and off,
 * a sign-in, campaigns that can be made and changed, and failures on demand. Mocked: it proves Selestial's side only.
 */
import { createHmac } from "node:crypto";
import { vi } from "vitest";

import { api, internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { answerAsMeta, SIM } from "../convex/lib/marketing/metaSimulator";
import { company, type T } from "./harness";
import { homeSpec, publish } from "./salesHarness";
import { billing } from "./setupBilling";

const KEY = btoa(String.fromCharCode(...new Uint8Array(32).map((_, i) => i + 3)));
export const APP_ID = "1234567890";
export const APP_SECRET = "meta-secret-not-real";
export const VERIFY_TOKEN = "verify-token-not-real-0123";
export const META_ENV = { MAILBOX_TOKEN_KEY: KEY, CONVEX_SITE_URL: "https://deployment.convex.site.test", APP_ORIGIN: "https://app.selestial.test", META_MARKETING_APP_ID: APP_ID, META_MARKETING_APP_SECRET: APP_SECRET, META_LEAD_CAPTURE: "on", META_WEBHOOK_VERIFY_TOKEN: VERIFY_TOKEN } as const;
export { SIM };

export type FakeLead = { id: string; form?: string; at?: number; answers: Record<string, string>; ticked?: string[]; source?: { organic?: boolean; campaign?: string; adset?: string; ad?: string; platform?: string } | "refused" };
type Obj = { id: string; kind: "campaign" | "creative" | "adset" | "ad"; status: string; params: Record<string, string>; endsAt?: string };
export type MetaCall = { method: string; path: string; params: URLSearchParams; headers: Record<string, string>; raw: string };

export function fakeMeta(options: { scopes?: string[]; person?: string } = {}) {
  const calls: MetaCall[] = [];
  const leads = new Map<string, FakeLead>();
  const objects = new Map<string, Obj>();
  const keys = new Map<string, string>();
  let fields: string[] | null = null;
  let forms: unknown[] | null = null;
  let next = 700000000000;
  /** The first rule that matches a call answers it, as many times as it says. */
  const rules: { when: (call: MetaCall) => boolean; times: number; status?: number; error?: { message: string; code: number }; lost?: "before" | "after" }[] = [];
  const state = { scopes: options.scopes ?? ["ads_read"], person: options.person ?? "555000111", tasks: ["ADVERTISE", "MANAGE"], testLeads: [] as string[], accounts: [{ account_id: SIM.account, name: "Harborview Ads", currency: "USD", timezone_name: "America/New_York", account_status: 1, business_name: "Harborview" }] as Record<string, unknown>[] };
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

  function answer(call: MetaCall): Response {
    const { method, path, params } = call;
    if (path === "/oauth/access_token") return json({ access_token: params.get("grant_type") ? "long-lived" : "short-lived", expires_in: 5_000_000 });
    if (path === "/me") return json({ id: state.person, name: "Avery Stone" });
    if (path === "/me/permissions") return json({ data: state.scopes.map((permission) => ({ permission, status: "granted" })) });
    if (path === "/me/adaccounts") return json({ data: state.accounts });
    if (path === "/me/accounts") return json({ data: [{ id: SIM.page, name: "Harborview Cleaning", tasks: state.tasks, instagram_business_account: { username: "harborviewclean" } }] });
    if (path === `/act_${SIM.account}/adspixels`) return json({ data: [{ id: SIM.dataset, name: "Harborview website" }] });
    if (path === `/${SIM.page}/subscribed_apps`) {
      if (method === "GET") return json({ data: [{ id: "42", subscribed_fields: ["feed"] }, ...(fields ? [{ id: APP_ID, subscribed_fields: fields }] : [])] });
      fields = method === "DELETE" ? null : params.get("subscribed_fields")!.split(",");
      return json({ success: true });
    }
    if (path === `/${SIM.page}/leadgen_forms` && forms) return json({ data: forms });
    if (path.endsWith("/test_leads")) return json({ data: state.testLeads.map((id) => ({ id })) });
    const id = path.slice(1).split("/")[0];
    if (path === `/${SIM.homeForm}/leads` && leads.size) {
      const between = JSON.parse(params.get("filtering") ?? "[]") as { operator: string; value: number }[];
      const from = (between.find((f) => f.operator === "GREATER_THAN_OR_EQUAL")?.value ?? 0) * 1000;
      const to = (between.find((f) => f.operator === "LESS_THAN")?.value ?? Infinity) * 1000;
      return json({ data: [...leads.values()].filter((l) => (l.at ?? Date.now()) >= from && (l.at ?? Date.now()) < to).map(body) });
    }
    const lead = method === "GET" && path === `/${id}` ? leads.get(id) : undefined;
    if (lead) {
      if (!(params.get("fields") ?? "").includes("campaign_id")) return json(body(lead));
      if (lead.source === "refused") return json({ error: { message: "(#200) Requires ads permission", code: 200 } }, 403);
      const s = lead.source ?? { campaign: SIM.homeCampaign, ad: SIM.homeAd, adset: SIM.homeAdSet, platform: "fb" };
      return json({ id: lead.id, ...(s.organic !== undefined ? { is_organic: s.organic } : { is_organic: false }), ...(s.platform ? { platform: s.platform } : {}), ...(s.ad ? { ad_id: s.ad } : {}), ...(s.adset ? { adset_id: s.adset } : {}), ...(s.campaign ? { campaign_id: s.campaign, campaign_name: "Recurring home cleaning | Baltimore" } : {}) });
    }
    // Making and changing campaigns.
    const made = /^\/act_\d+\/(campaigns|adcreatives|adsets|ads)$/.exec(path)?.[1];
    if (made && method === "POST") {
      const key = call.headers["x-client-idempotent-key"];
      if (key && keys.has(key)) return json({ id: keys.get(key) });
      next += 1;
      const newId = String(next);
      objects.set(newId, { id: newId, kind: made === "campaigns" ? "campaign" : made === "adcreatives" ? "creative" : made === "adsets" ? "adset" : "ad", status: params.get("status") ?? "", params: Object.fromEntries(params) });
      if (key) keys.set(key, newId);
      return json({ id: newId });
    }
    const child = /^\/(\d+)\/(adsets|ads)$/.exec(path);
    if (child && objects.has(child[1])) {
      const sets = [...objects.values()].filter((o) => o.kind === "adset" && o.params.campaign_id === child[1]);
      const rows = child[2] === "adsets" ? sets : [...objects.values()].filter((o) => o.kind === "ad" && sets.some((s) => s.id === o.params.adset_id));
      return json({ data: rows.map((o) => ({ id: o.id, status: o.status, effective_status: o.status, ...(o.kind === "adset" ? { daily_budget: o.params.daily_budget, end_time: o.endsAt } : {}) })) });
    }
    const object = objects.get(id);
    if (object) {
      if (method === "GET") return json({ id, status: object.status, effective_status: object.status });
      if (params.get("status")) object.status = params.get("status")!;
      if (params.get("daily_budget")) object.params.daily_budget = params.get("daily_budget")!;
      if (params.get("end_time")) object.endsAt = params.get("end_time")!;
      return json({ success: true });
    }
    const base = answerAsMeta({ method, url: `https://graph.facebook.com/v27.0${path}?${params}`, body: method === "GET" ? "" : params.toString() }, Date.now());
    return json(base.body, base.status);
  }
  const body = (l: FakeLead) => ({ id: l.id, form_id: l.form ?? SIM.homeForm, created_time: new Date(l.at ?? Date.now()).toISOString(), field_data: Object.entries(l.answers).map(([name, value]) => ({ name, values: [value] })), custom_disclaimer_responses: [{ checkbox_key: "text_ok", is_checked: l.ticked?.includes("text_ok") ? "1" : "" }] });

  const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.host !== "graph.facebook.com") return new Response(JSON.stringify({ error: `not faked: ${url.host}` }), { status: 404 });
    const method = init?.method ?? "GET";
    const raw = typeof init?.body === "string" ? init.body : "";
    const call: MetaCall = { method, path: url.pathname.replace(/^\/v\d+\.\d+/, ""), params: method === "GET" ? url.searchParams : new URLSearchParams(raw), headers: Object.fromEntries(new Headers(init?.headers).entries()), raw };
    calls.push(call);
    const rule = rules.find((r) => r.times > 0 && r.when(call));
    if (rule) {
      rule.times -= 1;
      if (rule.lost === "before") throw new TypeError("connection reset");
      if (rule.lost === "after") {
        answer(call);
        throw new TypeError("connection reset");
      }
      return json({ error: rule.error ?? { message: "failed", code: 1 } }, rule.status ?? 400);
    }
    return answer(call);
  });
  vi.stubGlobal("fetch", fetcher);
  return {
    calls,
    leads,
    objects,
    state,
    rules,
    get fields() {
      return fields;
    },
    set fields(value: string[] | null) {
      fields = value;
    },
    set forms(value: unknown[] | null) {
      forms = value;
    },
    add: (lead: FakeLead) => leads.set(lead.id, lead),
    writes: () => calls.filter((c) => c.method !== "GET"),
  };
}
export type FakeMeta = ReturnType<typeof fakeMeta>;

export const signed = (body: string, secret = APP_SECRET) => `sha256=${createHmac("sha256", secret).update(body, "utf8").digest("hex")}`;
export const signedRequest = (data: unknown, secret = APP_SECRET) => {
  const payload = Buffer.from(JSON.stringify(data)).toString("base64url");
  return `${createHmac("sha256", secret).update(payload).digest("base64url")}.${payload}`;
};
/** Meta's own notice, in Meta's own shape: ids as bare numbers, as its documentation shows them. */
export const notice = (...leads: { id: string; form?: string; page?: string; ad?: string; at?: number }[]) =>
  `{"object":"page","entry":[{"id":${SIM.page},"time":1,"changes":[${leads.map((l) => `{"field":"leadgen","value":{"leadgen_id":${l.id},"page_id":${l.page ?? SIM.page},"form_id":${l.form ?? SIM.homeForm},${l.ad ? `"ad_id":${l.ad},` : ""}"created_time":${Math.floor((l.at ?? Date.now()) / 1000)}}}`).join(",")}]}]}`;
export const post = (t: T, body: string, signature = signed(body)) => t.fetch("/webhooks/meta/leadgen", { method: "POST", body, headers: { "content-type": "application/json", "x-hub-signature-256": signature } });
export const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);

/** Only what is due in the next minute, as it would run: a cleanup set for ten minutes from now waits. */
export async function soon(t: T) {
  for (let i = 0; i < 6; i += 1) {
    vi.advanceTimersByTime(5_000);
    await t.finishInProgressScheduledFunctions();
  }
}

export async function metaCompany(t: T, subject = "owner-m", name = "Harborview Cleaning") {
  const owner = await company(t, subject, name);
  billing.seed(owner.companyId, { plan: "operate", grant: 1000 });
  await t.action(internal.billing.syncCompany, { companyId: owner.companyId });
  await t.run(async (ctx) => {
    const row = (await ctx.db.get(owner.companyId))!;
    await ctx.db.patch(owner.companyId, { timezone: "America/New_York", businessSettings: { ...(row.businessSettings ?? {}), serviceAreas: ["21230", "21224"] } });
  });
  const serviceKey = await publish(owner.as, owner.companyId, homeSpec());
  return { t, ...owner, serviceKey };
}
export type M = Awaited<ReturnType<typeof metaCompany>>;

/** Signs in through Meta's screen and back: state out, code in, the asset chosen by the Owner who started. */
export async function connectMeta(s: M, capability: "leads" | "conversions" | "ads" | "reporting", assetId: string) {
  const start = capability === "reporting" ? await s.as.mutation(api.marketingMeta.startConnect, { companyId: s.companyId }) : await s.as.mutation(api.marketingMetaAccess.startConnect, { companyId: s.companyId, capability });
  const state = new URL(start.url).searchParams.get("state")!;
  const back = await s.t.fetch(`/oauth/meta/callback?state=${state}&code=abc`, { method: "GET" });
  const location = new URL(back.headers.get("location")!);
  const token = location.searchParams.get("pending");
  if (!token) return { outcome: location.searchParams.get("meta")!, location };
  if (capability === "reporting") await s.as.mutation(api.marketingMeta.confirmConnect, { companyId: s.companyId, token, accountId: assetId });
  else await s.as.mutation(api.marketingMetaAccess.confirmConnect, { companyId: s.companyId, token, assetId });
  await settle(s.t);
  return { outcome: "connected", location };
}

export const LEAD_SCOPES = ["pages_show_list", "pages_read_engagement", "pages_manage_metadata", "pages_manage_ads", "leads_retrieval"];
export const CONSENT = { checkboxKey: "text_ok", channel: "sms" as const, wording: "I agree to receive text messages from Harborview Cleaning about my request. Reply STOP to opt out." };

/** Connected for leads with the home form chosen. */
export async function withForm(s: M, meta: FakeMeta, over: { followUp?: "review" | "sales"; ownerMemberId?: Id<"members"> } = {}) {
  meta.state.scopes = LEAD_SCOPES;
  await connectMeta(s, "leads", SIM.page);
  const { forms } = await s.as.query(api.marketingLeadDelivery.forms, { companyId: s.companyId });
  const form = forms.find((f) => f.metaId === SIM.homeForm)!;
  await s.as.mutation(api.marketingLeadDelivery.saveForm, { companyId: s.companyId, formId: form.id, mapping: form.mapping, kind: "residential", followUp: over.followUp ?? "review", consents: [CONSENT], ...(over.ownerMemberId ? { ownerMemberId: over.ownerMemberId } : {}) });
  await settle(s.t);
  return form.id;
}

const DAY = 86_400_000;
const HOUR = DAY / 24;
/** A lead's own booking, visit and payment, as Sales, Dispatch and Finance record them. */
export async function booked(s: M, leadId: string, input: { status?: "confirmed" | "cancelled" | "requested"; paidCents?: number; at?: number; refundedCents?: number; completed?: boolean; earlierPayment?: boolean }) {
  const now = input.at ?? Date.now();
  return s.t.run(async (ctx) => {
    const row = (await ctx.db.query("salesOpportunities").withIndex("by_company_dedupe", (q) => q.eq("companyId", s.companyId).eq("dedupeKey", `meta-lead:${leadId}`)).first())!;
    const customerId = row.customerId!;
    const version = (await ctx.db.query("serviceVersions").collect()).find((v) => v.companyId === s.companyId)!;
    const propertyId = await ctx.db.insert("properties", { companyId: s.companyId, customerId, address: { line1: "1 Test St", city: "Baltimore", region: "MD", postalCode: "21230" }, kind: "home", accessInstructions: "Key under the mat", status: "active", createdAt: now });
    const draftId = await ctx.db.insert("salesDrafts", { companyId: s.companyId, mode: "booking", segment: "residential", bookingKind: "one_time", body: {}, revision: 0, status: "confirmed", createdAt: 0, updatedAt: 0 });
    const serviceQuoteId = await ctx.db.insert("serviceQuotes", { companyId: s.companyId, serviceId: version.serviceId, versionId: version._id, version: version.version, engineVersion: 1, input: "{}", inputHash: "fixture", outcome: "firm", totalCents: 30000, per: "visit", lines: [], purpose: "sales", createdBy: { kind: "system" }, createdAt: 0 } as never);
    const status = input.status ?? "confirmed";
    const jobId = status === "requested" ? undefined : await ctx.db.insert("jobs", { companyId: s.companyId, customerId, propertyId, serviceType: "Cleaning", scope: "", requiredSkills: [], priceCents: 30000, startsAt: now - DAY, endsAt: now - DAY + HOUR, status: status === "cancelled" ? "cancelled" : input.completed ? "completed" : "scheduled", createdAt: now });
    const bookingId = await ctx.db.insert("bookings", { companyId: s.companyId, draftId, opportunityId: row._id, customerId, propertyId, kind: "one_time", status, idempotencyKey: leadId, serviceKey: s.serviceKey, versionId: version._id, quoteInput: {}, serviceQuoteId, priceCents: 30000, slot: { startsAt: now - DAY, endsAt: now - DAY + HOUR, arrivalWindowMinutes: 0, crew: 1, proposed: false }, requirements: { payment: { policy: "after_service", dueNowCents: 0, state: "not_required" }, agreement: { state: "not_required" }, schedule: { state: "confirmed" } }, ...(jobId ? { jobId } : {}), handoff: { state: "done", attempts: 1 }, ...(status === "confirmed" ? { confirmedAt: now } : {}), createdAt: now, updatedAt: now });
    await ctx.db.patch(row._id, { bookingId, qualifiedAt: now, ...(status === "confirmed" ? { stage: "won" as const, wonAt: now } : {}) });
    const pay = async (cents: number, at: number, job?: Id<"jobs">) => {
      const invoiceId = await ctx.db.insert("invoices", { companyId: s.companyId, customerId, ...(job ? { jobId: job } : {}), status: "paid", lines: [], taxRateBps: 0, totals: { subtotalCents: cents, discountCents: 0, taxCents: 0, totalCents: cents, paidCents: cents, refundedCents: 0, creditedCents: 0, balanceCents: 0, processingCents: 0 }, revision: 0, createdAt: at, updatedAt: at });
      return ctx.db.insert("payments", { companyId: s.companyId, invoiceId, customerId, amountCents: cents, method: "card", source: "stripe", status: "succeeded", clientKey: `${leadId}:${at}`, refundedCents: 0, succeededAt: at, createdAt: at, updatedAt: at });
    };
    if (input.earlierPayment) await pay(9900, now - 300 * DAY);
    const paymentId = input.paidCents ? await pay(input.paidCents, now, jobId) : null;
    if (paymentId && input.refundedCents) await ctx.db.patch(paymentId, { refundedCents: input.refundedCents });
    return paymentId;
  });
}


export const person = (n: number, over: Partial<Record<string, string>> = {}): Record<string, string> => ({ full_name: `Person ${n}`, email: `person${n}@example.com`, phone_number: `+1410555${String(1000 + n).slice(-4)}`, zip_code: "21230", how_often: "Every other week", home_size: "1,500", start_date: "Next week", ...(over as Record<string, string>) });
