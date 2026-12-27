/**
 * A made-up Meta for the sandbox (docs/marketing/06-meta-demo.md): one fictional Baltimore cleaning company's ad account, Page,
 * forms and leads, answered in the shape Meta answers. Selestial's own code runs unchanged above it: the webhook, the mapping,
 * Sales' intake, the reader and the numbers are the real ones.
 *
 * It exists only for a connection the sandbox's demo made (`simulated: true`), and refuses to answer anywhere else, whatever a
 * record says. It keeps nothing between calls: everything follows from the ids and the clock, so dates are always recent. It
 * runs no ads: there is no way to make, turn on or pay for a campaign here.
 *
 * Everyone in it is invented. Addresses end in example.com and numbers are from the range set aside for fiction.
 */
import { internalEnvironment } from "../presenter/identity";
import type { Fetch, MetaApp } from "./meta";

/** Never a real app: this id and secret mean nothing to Meta, and only the simulator is ever asked with them. */
export const SIMULATED_APP: MetaApp = { appId: "1000000000", appSecret: "simulated", version: "v27.0" };
export const SIMULATED_SITE = "simulated";

export const SIM = {
  account: "900000000000001",
  accountName: "Harborview Cleaning Co. (simulated)",
  page: "900000000000010",
  pageName: "Harborview Cleaning Co. (simulated)",
  dataset: "900000000000020",
  homeForm: "900000000000101",
  officeForm: "900000000000102",
  homeCampaign: "900000000000201",
  officeCampaign: "900000000000202",
  otherCampaign: "900000000000203",
  homeAdSet: "900000000000301",
  officeAdSet: "900000000000302",
  homeAd: "900000000000401",
  officeAd: "900000000000402",
} as const;

const DAY = 24 * 60 * 60 * 1000;

export const SIM_QUESTIONS = [
  { key: "full_name", label: "Full name", type: "FULL_NAME" },
  { key: "email", label: "Email", type: "EMAIL" },
  { key: "phone_number", label: "Phone number", type: "PHONE" },
  { key: "zip_code", label: "ZIP code", type: "ZIP" },
  { key: "how_often", label: "How often would you like a cleaning?", type: "CUSTOM" },
  { key: "home_size", label: "About how many square feet is your home?", type: "CUSTOM" },
  { key: "start_date", label: "When would you like to start?", type: "CUSTOM" },
] as const;
export const SIM_CHECKBOX = { key: "text_ok", wording: "I agree to receive text messages from Harborview Cleaning Co. about my request. Reply STOP to opt out. Message and data rates may apply." };

type Who = { name: string; zip: string; often: string; size: string; start: string; ok: boolean };
const PEOPLE: readonly Who[] = [
  { name: "Dana Whitlock", zip: "21230", often: "Every other week", size: "1,450", start: "Next week", ok: true },
  { name: "Marcus Oyelaran", zip: "21224", often: "Weekly", size: "1,800 - 2,000", start: "As soon as possible", ok: true },
  { name: "Priya Raman", zip: "21210", often: "Every other week", size: "2400", start: "The first week of the month", ok: false },
  { name: "Colleen Byrne", zip: "21211", often: "Monthly", size: "1,100", start: "Not sure yet", ok: true },
  { name: "Theo Alvarez", zip: "21231", often: "Every other week", size: "1600", start: "Next Friday", ok: true },
  { name: "Janelle Brooks", zip: "21218", often: "Weekly", size: "2,100", start: "This week", ok: true },
  { name: "Sam Kowalczyk", zip: "21224", often: "Just once", size: "900", start: "Saturday", ok: false },
  { name: "Renee Carter", zip: "21209", often: "Every other week", size: "2,750", start: "In two weeks", ok: true },
  { name: "Grace Lindqvist", zip: "21212", often: "Every other week", size: "1,900", start: "Any weekday", ok: true },
  { name: "Omar Haddad", zip: "21230", often: "Monthly", size: "1300", start: "Next month", ok: true },
];
/** A lead's number holds when it was sent and who sent it, so the same lead always reads the same. */
export const SIM_TEST_PERSON = 99;
export const simLeadId = (sentAt: number, person: number): string => `9${Math.floor(sentAt / 1000)}${String(person).padStart(2, "0")}`;
const leadParts = (id: string) => (/^9\d{10}\d{2}$/.test(id) ? { sentAt: Number(id.slice(1, 11)) * 1000, person: Number(id.slice(11)) } : null);
export const simPerson = (person: number): Who => PEOPLE[person % PEOPLE.length];

function lead(id: string) {
  const parts = leadParts(id);
  if (!parts) return null;
  const created_time = new Date(parts.sentAt).toISOString().replace(".000Z", "+0000");
  if (parts.person === SIM_TEST_PERSON) return { id, form_id: SIM.homeForm, created_time, field_data: SIM_QUESTIONS.map((q) => ({ name: q.key, values: [q.type === "EMAIL" ? "test@fb.com" : `<test lead: dummy data for ${q.key}>`] })), custom_disclaimer_responses: [{ checkbox_key: SIM_CHECKBOX.key, is_checked: "1" }] };
  const who = simPerson(parts.person);
  const email = `${who.name.toLowerCase().replace(/[^a-z]+/g, ".")}@example.com`;
  const values: Record<string, string> = { full_name: who.name, email, phone_number: `+1410555${String(100 + (parts.person % 100)).padStart(4, "0")}`, zip_code: who.zip, how_often: who.often, home_size: who.size, start_date: who.start };
  return { id, form_id: SIM.homeForm, created_time, field_data: SIM_QUESTIONS.map((q) => ({ name: q.key, values: [values[q.key]] })), custom_disclaimer_responses: [{ checkbox_key: SIM_CHECKBOX.key, is_checked: who.ok ? "1" : "" }] };
}

/** Three steady weeks: the lead campaign spends more, and the office one starts later. Same day, same numbers, every time. */
function dayFor(campaign: string, day: string): { spend: number; impressions: number; clicks: number; leads: number } | null {
  const n = Math.floor(Date.parse(`${day}T00:00:00Z`) / DAY);
  if (campaign === SIM.homeCampaign) return { spend: 13 + (n * 7) % 6 + ((n * 13) % 100) / 100, impressions: 820 + ((n * 131) % 260), clicks: 19 + ((n * 5) % 11), leads: n % 2 };
  if (campaign === SIM.officeCampaign) return { spend: 9 + (n * 5) % 4 + ((n * 29) % 100) / 100, impressions: 540 + ((n * 97) % 180), clicks: 8 + ((n * 3) % 7), leads: 0 };
  return null;
}

const NAMES: Record<string, { name: string; campaign: string; adSet: string; adSetName: string; ad: string; adName: string }> = {
  [SIM.homeCampaign]: { name: "Recurring home cleaning | Baltimore", campaign: SIM.homeCampaign, adSet: SIM.homeAdSet, adSetName: "Baltimore homeowners", ad: SIM.homeAd, adName: "Same cleaner every visit" },
  [SIM.officeCampaign]: { name: "Office walkthroughs | Instagram", campaign: SIM.officeCampaign, adSet: SIM.officeAdSet, adSetName: "Office managers, Inner Harbor", ad: SIM.officeAd, adName: "Book a free walkthrough" },
};

function insights(params: URLSearchParams, now: number) {
  const range = JSON.parse(params.get("time_range") ?? "{}") as { since?: string; until?: string };
  const level = params.get("level") ?? "campaign";
  const data = [];
  const first = Math.max(Date.parse(`${range.since}T00:00:00Z`), Math.floor(now / DAY) * DAY - 20 * DAY);
  const last = Date.parse(`${range.until}T00:00:00Z`);
  for (let at = first; at <= last; at += DAY) {
    const day = new Date(at).toISOString().slice(0, 10);
    const rows = Object.values(NAMES).flatMap((n) => {
      const d = dayFor(n.campaign, day);
      return d ? [{ n, d }] : [];
    });
    const shape = (d: NonNullable<ReturnType<typeof dayFor>>) => ({ account_currency: "USD", attribution_setting: "7d_click_1d_view", date_start: day, date_stop: day, spend: d.spend.toFixed(2), impressions: String(d.impressions), clicks: String(d.clicks + 6), inline_link_clicks: String(d.clicks), ...(d.leads ? { actions: [{ action_type: "lead", value: String(d.leads) }, { action_type: "onsite_conversion.lead_grouped", value: String(d.leads) }] } : {}) });
    if (level === "account") {
      const sum = rows.reduce((a, { d }) => ({ spend: a.spend + d.spend, impressions: a.impressions + d.impressions, clicks: a.clicks + d.clicks, leads: a.leads + d.leads }), { spend: 0, impressions: 0, clicks: 0, leads: 0 });
      data.push({ account_id: SIM.account, account_name: SIM.accountName, ...shape(sum) });
    } else for (const { n, d } of rows) data.push({ campaign_id: n.campaign, campaign_name: n.name, ...(level !== "campaign" ? { adset_id: n.adSet, adset_name: n.adSetName } : {}), ...(level === "ad" ? { ad_id: n.ad, ad_name: n.adName } : {}), ...shape(d) });
  }
  return { data };
}

const refuse = (message: string, code = 100, status = 400) => ({ status, body: { error: { message, code } } });

/** Meta's answer to one request, or an error in Meta's own shape. Pure: the same request at the same time gets the same answer. */
export function answerAsMeta(input: { method: string; url: string; body: string }, now: number): { status: number; body: unknown } {
  const url = new URL(input.url);
  const path = url.pathname.replace(/^\/v\d+\.\d+/, "");
  const params = input.method === "GET" ? url.searchParams : new URLSearchParams(input.body);
  const ok = (body: unknown) => ({ status: 200, body });
  if (input.method === "POST" && path === `/${SIM.dataset}/events`) return ok({ events_received: 1, fbtrace_id: "simulated" });
  if (path === `/${SIM.page}/subscribed_apps`) return ok(input.method === "GET" ? { data: [{ id: SIMULATED_APP.appId, subscribed_fields: ["leadgen"] }] } : { success: true });
  if (input.method !== "GET") return refuse("The sandbox's Meta takes no other changes.", 200, 403);
  if (path === `/${SIM.page}`) return ok({ id: SIM.page, access_token: "simulated-page-access" });
  if (path === `/act_${SIM.account}/campaigns`)
    return ok({
      data: [
        { id: SIM.homeCampaign, name: NAMES[SIM.homeCampaign].name, objective: "OUTCOME_LEADS", effective_status: "ACTIVE", start_time: new Date(now - 20 * DAY).toISOString() },
        { id: SIM.officeCampaign, name: NAMES[SIM.officeCampaign].name, objective: "OUTCOME_TRAFFIC", effective_status: "ACTIVE", start_time: new Date(now - 20 * DAY).toISOString() },
        { id: SIM.otherCampaign, name: "Boosted post: spring hours", objective: "OUTCOME_ENGAGEMENT", effective_status: "PAUSED", start_time: new Date(now - 200 * DAY).toISOString() },
      ],
    });
  if (path === `/act_${SIM.account}/insights`) return ok(insights(params, now));
  if (path === `/${SIM.page}/leadgen_forms`)
    return ok({
      data: [
        { id: SIM.homeForm, name: "Recurring home cleaning quote", status: "ACTIVE", locale: "en_US", questions: SIM_QUESTIONS, legal_content: { custom_disclaimer: { checkboxes: [{ key: SIM_CHECKBOX.key, text: SIM_CHECKBOX.wording }] } } },
        { id: SIM.officeForm, name: "Old spring giveaway", status: "ARCHIVED", locale: "en_US", questions: SIM_QUESTIONS.slice(0, 2) },
      ],
    });
  if (path.endsWith("/test_leads")) return ok({ data: [] });
  if (path === `/${SIM.homeForm}/leads`) {
    const between = JSON.parse(params.get("filtering") ?? "[]") as { operator: string; value: number }[];
    const from = (between.find((f) => f.operator === "GREATER_THAN_OR_EQUAL")?.value ?? 0) * 1000;
    const to = (between.find((f) => f.operator === "LESS_THAN")?.value ?? now / 1000) * 1000;
    // One earlier lead every four days, at noon, back to when the campaign began.
    const today = Math.floor(now / DAY) * DAY;
    const data = [];
    for (let back = 4; back <= 20; back += 4) {
      const at = today - back * DAY + 12 * 60 * 60 * 1000;
      if (at >= from && at < to) data.push({ ...lead(simLeadId(at, 5 + back / 4))!, ad_id: SIM.homeAd });
    }
    return ok({ data });
  }
  const one = /^\/(\d+)$/.exec(path)?.[1];
  const found = one ? lead(one) : null;
  if (found) return ok((params.get("fields") ?? "").includes("campaign_id") ? { id: found.id, is_organic: false, platform: "fb", ad_id: SIM.homeAd, adset_id: SIM.homeAdSet, campaign_id: SIM.homeCampaign, campaign_name: NAMES[SIM.homeCampaign].name } : found);
  const ad = Object.values(NAMES).find((n) => n.ad === one);
  if (ad) return ok({ id: ad.ad, campaign_id: ad.campaign, adset_id: ad.adSet, account_id: SIM.account });
  return refuse("Unsupported get request. Object does not exist in the sandbox's Meta.");
}

/** A `fetch` that only ever reaches the simulator, and only on the sandbox. */
export function simulatedMeta(): Fetch {
  return (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    if (internalEnvironment().kind !== "sandbox") throw new Error("The Meta simulator answers only on the sandbox.");
    const { status, body } = answerAsMeta({ method: init?.method ?? "GET", url: String(input), body: typeof init?.body === "string" ? init.body : "" }, Date.now());
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  }) as Fetch;
}
