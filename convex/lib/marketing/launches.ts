/**
 * Marketing › Launch ads (docs/marketing/07-launch.md): one owner goal across channels. Starting a draft from the
 * owner's words and the company's records, changing it, keeping every version, and saying what is ready and what isn't.
 * The screens, the change box and Chat all use these functions, so none can do what another can't.
 *
 * A launch groups Marketing's ordinary campaigns, one per channel. Each keeps its own versions, approval, steps, ad
 * account record and spending; the launch adds the shared brief, the combined budget and the Owner's one review.
 * Nothing here reaches an ad platform.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { userError } from "../errors";
import { byMember, recordEvent } from "../events";
import { fileUrl } from "../files/intake";
import { linkOrigin } from "../dispatch/links";
import { hashToken } from "../recruiter/secrets";
import { businessSettingsOf } from "../settings/business";
import { agentState, requireLaunches } from "./access";
import { amountQuestion, GOAL_FOR, readRequest, type Edit } from "./brief";
import { editableVersion, problemsFor, versionOf } from "./campaigns";
import { freeCleanerHours, servicesThatFit } from "./capacity";
import { composeStages, workWords } from "./compose";
import { SIZE_SPECS, type Size } from "./creative/catalog";
import { factsOf as setFacts, pickProblem, standingOf } from "./creative/sets";
import { googleAccounts, instructionsOf, launchProblem, leadFormsOf, metaPageOf, platformReady, targetOf } from "./execution";
import { measure, readFunnel } from "./funnel";
import { adPlatformOf, channelName, fingerprintOf, LEAD_FORM_CTAS, maskedId, type Instructions } from "./instructions";
import { addDays, dailyFromTotal, dayCount, dayWords, defaultWeights, divide, isDay, planned, planProblems, recommend, usd } from "./launchPlan";
import { switchedOnHere } from "./metaCapabilities";
import { liveGrant } from "./metaGrants";
import { capacityAhead } from "./opportunities";
import { assetFacts, bookingPageUrl, kindsFromServices, servicesOf, setupOf } from "./records";
import type { AdPlatform, AdTarget, LaunchBrief, LaunchChange } from "./schema";
import { launchMode } from "./release";
import { cleanStage } from "./stages";
import { CHANNEL_WORDS, SERVICE_KIND_WORDS, STAGE_WORDS, type Channel, type ServiceKind, type Stages } from "./spec";
import { createCampaignFor } from "./workspace";

type Ctx = QueryCtx | MutationCtx;
export type Launch = Doc<"marketingLaunches">;
export type Acting = MutationCtx & { company: Doc<"companies">; companyId: Id<"companies">; member: Doc<"members"> };
/** An approval, and a plan prepared under it, is good for this long. After that the Owner reads it again. */
export const APPROVAL_LIFE_MS = 14 * 24 * 60 * 60 * 1000;
export const DEFAULT_DAYS = 14;

export const dayIn = (at: number, timezone: string) => new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(at));
const line = (value: string | undefined, max: number) => (value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const lockOf = (channel: Channel, field: string) => `${channel}.${field}`;

export async function ownedLaunch(ctx: Ctx & { companyId: Id<"companies"> }, launchId: Id<"marketingLaunches">): Promise<Launch> {
  const row = await ctx.db.get(launchId);
  if (!row || row.companyId !== ctx.companyId) throw userError("Not found.", "not_found");
  return row;
}

export type Channeled = { channel: Channel; campaign: Doc<"marketingCampaigns">; version: Doc<"marketingCampaignVersions"> };
/** The launch's campaigns as they stand, each with the version being worked on. */
export async function channelsOf(ctx: Ctx, launch: Launch): Promise<Channeled[]> {
  const out: Channeled[] = [];
  for (const { channel, campaignId } of launch.channels) {
    const campaign = await ctx.db.get(campaignId);
    const version = campaign && campaign.companyId === launch.companyId ? await versionOf(ctx, campaign, campaign.currentVersionId) : null;
    if (campaign && version) out.push({ channel, campaign, version });
  }
  return out;
}

// ── What the company's records give ──────────────────────────────────────────────────────────────

export type Photo = { id: string; label: string; url: string | null; generated: boolean; rights: string };
/**
 * Photos that may be used in an ad now: approved for ads, and with the customer's permission when it is a real job. A file
 * made for one ad of a creative set isn't among them: it carries that ad's own words, so it is picked with them.
 */
export async function adPhotos(ctx: Ctx, companyId: Id<"companies">, max = 12): Promise<Photo[]> {
  const rows = (await ctx.db.query("mediaAssets").withIndex("by_company_created", (q) => q.eq("companyId", companyId)).order("desc").take(200)).filter((a) => a.kind === "image" && a.archivedAt === undefined && a.adApproval?.state === "approved" && a.creative === undefined);
  const facts = await assetFacts(ctx, companyId, rows.map((r) => r._id));
  const out: Photo[] = [];
  for (const row of rows) {
    const fact = facts.get(row._id);
    if (!fact || fact.notForAds || (fact.real && !fact.permission)) continue;
    out.push({ id: row._id, label: row.label, url: await fileUrl(ctx, row.storageId), generated: fact.generated, rights: fact.generated && fact.real ? "Your photos with AI-made pictures, approved for ads" : fact.generated ? "Made with AI, approved for ads" : fact.real ? `A real job, with permission: ${row.marketingPermission?.note || "recorded"}` : "Yours, approved for ads" });
    if (out.length >= max) break;
  }
  return out;
}

const PAGE_FOR: Record<ServiceKind, readonly string[]> = { residential_recurring: ["recurring", "residential"], residential_one_time: ["residential", "recurring"], move_in_out: ["residential"], commercial: ["commercial"], office: ["commercial"], short_term_rental: ["short_term_rental", "residential"] };
/** The published Selestial page that fits this work, where people ask for a price, a time or a walkthrough. */
export async function pageFor(ctx: Ctx, companyId: Id<"companies">, kind: ServiceKind): Promise<{ url: string; label: string } | null> {
  const origin = linkOrigin();
  const settings = await ctx.db.query("bookingSettings").withIndex("by_company", (q) => q.eq("companyId", companyId)).first();
  if (!origin?.startsWith("https://") || !settings?.handle) return null;
  const pages = await ctx.db.query("bookingExperiences").withIndex("by_company_status", (q) => q.eq("companyId", companyId).eq("status", "published")).order("desc").take(50);
  for (const wanted of PAGE_FOR[kind]) {
    const page = pages.find((p) => p.kind === wanted);
    if (page) return { url: `${origin}/b/${settings.handle}/${page.slug}`, label: page.name };
  }
  return null;
}

/** The ZIP codes the company serves in a named place, from its own clients' addresses. */
async function placeZips(ctx: Ctx, companyId: Id<"companies">, place: string, served: readonly string[]): Promise<{ zips: string[]; region: string | null }> {
  const wanted = place.split(",")[0].trim().toLowerCase();
  const rows = await ctx.db.query("properties").withIndex("by_company_customer", (q) => q.eq("companyId", companyId)).take(1000);
  const region = rows.map((r) => r.address?.region).find((r) => /^[A-Za-z]{2}$/.test(r ?? ""))?.toUpperCase() ?? null;
  const zips = [...new Set(rows.filter((r) => r.address?.city?.trim().toLowerCase() === wanted).map((r) => r.address.postalCode?.slice(0, 5)).filter((z): z is string => Boolean(z) && (!served.length || served.includes(z))))];
  return { zips, region };
}
async function withState(ctx: Ctx, companyId: Id<"companies">, city: string, known: readonly string[]): Promise<string> {
  if (/,\s*[A-Za-z]{2}$/.test(city)) return city;
  const state = known.map((c) => /,\s*([A-Za-z]{2})$/.exec(c)?.[1]).find(Boolean) ?? (await placeZips(ctx, companyId, city, [])).region;
  return state ? `${city}, ${state.toUpperCase()}` : city;
}

async function pastResults(ctx: Ctx, companyId: Id<"companies">) {
  const out = new Map<AdPlatform, { platform: AdPlatform; spendCents: number; booked: number; qualified: number }>();
  for (const state of ["launched", "ended"] as const) {
    for (const c of await ctx.db.query("marketingCampaigns").withIndex("by_company_state", (q) => q.eq("companyId", companyId).eq("state", state)).order("desc").take(10)) {
      const platform = c.channel ? adPlatformOf(c.channel) : null;
      if (!platform || !c.launch) continue;
      const m = measure({ ...(await readFunnel(ctx, companyId, c._id)), launchedAt: c.launch.at, now: Date.now() });
      if (!m.reported.spendCents) continue;
      const held = out.get(platform) ?? { platform, spendCents: 0, booked: 0, qualified: 0 };
      out.set(platform, { platform, spendCents: held.spendCents + m.reported.spendCents, booked: held.booked + m.matched.booked, qualified: held.qualified + m.matched.qualified });
    }
  }
  return [...out.values()];
}

const asksFor = (kind: ServiceKind, destination: LaunchBrief["destination"]) => (destination.kind === "instant_form" ? "form" : kind === "commercial" || kind === "office" ? "walkthrough" : "book") as "form" | "walkthrough" | "book";

// ── Starting ─────────────────────────────────────────────────────────────────────────────────────

/** A saved draft from the owner's words and the company's records. Free, and nothing leaves Selestial. */
export async function startLaunch(ctx: Acting, input: { request: string; kind?: ServiceKind; origin: Launch["origin"] }): Promise<Id<"marketingLaunches">> {
  requireLaunches(ctx.company);
  const now = Date.now();
  const today = dayIn(now, ctx.company.timezone);
  const request = line(input.request, 1000);
  const read = readRequest(request, today);
  const [setup, services, past] = await Promise.all([setupOf(ctx, ctx.companyId), servicesOf(ctx, ctx.companyId), pastResults(ctx, ctx.companyId)]);
  const sold = kindsFromServices(services);
  const kind = input.kind ?? read.kinds[0] ?? setup?.serviceKinds[0] ?? sold[0] ?? "residential_recurring";
  const fitting = services.filter((s) => kindsFromServices([s]).includes(kind));
  const service = fitting.find((s) => setup?.focusServiceKeys.includes(s.key)) ?? fitting[0] ?? null;
  const questions: LaunchBrief["questions"] = [];
  const notes: string[] = [];
  if (!input.kind && read.kinds.length > 1) questions.push({ id: "kind", words: "Which work is this campaign for? Each one needs its own words and its own page.", options: read.kinds.slice(0, 4).map((k) => ({ id: k, label: SERVICE_KIND_WORDS[k] })) });

  // Money and days. One amount, shared by every channel.
  const daily = read.amounts.find((a) => a.basis === "daily");
  const total = read.amounts.find((a) => a.basis === "total");
  const unclear = read.amounts.find((a) => a.basis === "unclear");
  const startOn = read.startOn ?? addDays(today, 1);
  const days = read.days ?? (read.endOn && read.endOn >= startOn ? dayCount(startOn, read.endOn) : DEFAULT_DAYS);
  const endOn = addDays(startOn, days - 1);
  if (!read.days && !read.endOn) notes.push(`You didn't say how long, so this plans ${DEFAULT_DAYS} days.`);
  if (!read.startOn) notes.push(`It starts ${dayWords(startOn)} unless you choose another day.`);
  if (read.days && read.endOn && read.endOn !== endOn) questions.push({ id: "end", words: `You said ${read.days} days and also until ${dayWords(read.endOn)}. Which is right?`, options: [{ id: endOn, label: `${read.days} days, until ${dayWords(endOn)}` }, { id: read.endOn, label: `Until ${dayWords(read.endOn)}` }] });
  let dailyCents = daily?.cents ?? (total ? dailyFromTotal(total.cents, days) : unclear ? dailyFromTotal(unclear.cents, days) : 0);
  let askedTotalCents = daily ? undefined : (total?.cents ?? unclear?.cents);
  if (daily && total && Math.abs(daily.cents * days - total.cents) > days) questions.push({ id: "amount", words: `${usd(daily.cents)} a day for ${days} days is ${usd(daily.cents * days)}, and you also said ${usd(total.cents)} in total. Which should it be?`, options: [{ id: `daily:${daily.cents}`, label: `${usd(daily.cents)} a day` }, { id: `total:${total.cents}`, label: `${usd(total.cents)} in total` }] });
  else if (unclear && !daily && !total) questions.push({ ...amountQuestion(unclear.cents, days), options: amountQuestion(unclear.cents, days).options.map((o) => ({ ...o, id: `${o.id}:${unclear.cents}` })) });
  if (!read.amounts.length) {
    dailyCents = setup?.monthlyBudgetCents ? Math.max(100, Math.floor(setup.monthlyBudgetCents / 30)) : 2000;
    askedTotalCents = undefined;
    if (setup?.monthlyBudgetCents) notes.push(`The budget is your Playbook's ${usd(setup.monthlyBudgetCents)} a month, as ${usd(dailyCents)} a day.`);
    else questions.push({ id: "amount", words: "What would you like to spend, for everything together?", options: [1500, 2000, 3000].map((c) => ({ id: `daily:${c}`, label: `${usd(c)} a day, ${usd(c * days)} in all` })) });
  }

  // Where. The service area, unless the place names ZIP codes in the company's own records.
  const served = businessSettingsOf(ctx.company).serviceAreas;
  const area = setup?.postalCodes.length ? setup.postalCodes : served;
  let postalCodes = [...area].slice(0, 200);
  let cities: string[] = [];
  const place = read.place;
  if (place) {
    const mine = await placeZips(ctx, ctx.companyId, place, area);
    if (mine.zips.length && area.length && mine.zips.length < area.length && mine.zips.length >= 2) {
      postalCodes = mine.zips;
      notes.push(`${place}: the ${mine.zips.length} ZIP codes in your service area where you already have clients there.`);
    } else if (postalCodes.length) notes.push(`${place}: all ${postalCodes.length} ZIP code${postalCodes.length === 1 ? "" : "s"} you serve.`);
    else cities = [await withState(ctx, ctx.companyId, place, setup?.cities ?? [])];
  } else if (!postalCodes.length) cities = (setup?.cities ?? []).slice(0, 50);

  // Where people go.
  const page = await pageFor(ctx, ctx.companyId, kind);
  const destination: LaunchBrief["destination"] = page ? { kind: "booking_page", ...page } : setup?.website ? { kind: "website", url: setup.website, label: "Your website" } : { kind: "booking_page", url: "", label: "No page yet" };
  if (!page && setup?.website) notes.push("You have no published Selestial page for this work, so it goes to your website. Selestial can't see bookings made there.");

  // Room for the work.
  const free = await freeCleanerHours(ctx, ctx.company, now).catch(() => null);
  const fits = free && free.cleaners > 0 ? servicesThatFit({ freeCleanerHours: free.free, crewSize: free.crewSize, hoursPerService: free.hoursPerService }) : null;
  if (fits !== null && read.capacityGoal && fits < read.capacityGoal) notes.push(`Your schedule has room for about ${fits} more visit${fits === 1 ? "" : "s"} in the next two weeks, less than the ${read.capacityGoal} you want.`);
  const ahead = await capacityAhead(ctx, ctx.company, now).catch(() => null);
  if (ahead && ahead.days > 0 && ahead.fits + ahead.tight === 0) {
    const later = addDays(startOn, 14);
    questions.push({ id: "capacity", words: "Your schedule has no room in the next ten days. When should this start?", options: [{ id: later, label: `Two weeks later, ${dayWords(later)}` }, { id: startOn, label: `Still on ${dayWords(startOn)}` }] });
  }
  if (!service) notes.push(`You have no published service for ${workWords(kind)}. Publish one in Services, so the ad sells something real.`);

  const photos = await adPhotos(ctx, ctx.companyId, 6);
  const metaChannel: Channel = read.instantForm ? "meta_lead_form" : "meta_to_booking";
  const asked: Channel[] | null = read.channels.length ? read.channels.map((c) => (c === "google" ? "google_search" : metaChannel)) : null;
  const recommendation = recommend({ dailyCents, asked, meta: metaChannel, approvedPhotos: photos.length, googleReady: (await platformReady(ctx, ctx.companyId, "google")) === null, metaReady: (await platformReady(ctx, ctx.companyId, "meta")) === null, past, commercial: kind === "commercial" || kind === "office" });
  const brief: LaunchBrief = { goal: GOAL_FOR[kind], serviceKind: kind, serviceKeys: service ? [service.key] : [], ...(read.capacityGoal ? { capacityGoal: read.capacityGoal } : {}), ...(place ? { place } : {}), dailyCents, ...(askedTotalCents ? { askedTotalCents } : {}), startOn, endOn, hardLimit: read.strict && read.amounts.length > 0, destination, questions, notes };
  const name = line(`${SERVICE_KIND_WORDS[kind]}${place ? `, ${place.split(",")[0]}` : ""}`, 80);
  const launchId = await ctx.db.insert("marketingLaunches", { companyId: ctx.companyId, name, request, brief, channels: [], setAside: [], recommendation, locks: [], version: 0, state: "open", origin: input.origin, createdBy: ctx.member._id, createdAt: now, updatedAt: now });
  const shares = divide(dailyCents, defaultWeights(recommendation.channels));
  const channels: Launch["channels"] = [];
  for (const [i, channel] of recommendation.channels.entries()) channels.push({ channel, campaignId: await addChannel(ctx, launchId, name, brief, channel, { postalCodes, cities }, shares[i], photos[0]?.id) });
  await ctx.db.patch(launchId, { channels });
  await saveVersion(ctx, (await ctx.db.get(launchId))!, "Drafted from what you asked for.", []);
  await recordEvent(ctx, { companyId: ctx.companyId, type: "marketing.launch_started", actor: byMember(ctx), subject: { table: "marketingLaunches", id: launchId }, data: { channels: channels.map((c) => c.channel).join(","), origin: input.origin } });
  return launchId;
}

/** One channel's own campaign, with words made from approved facts. */
async function addChannel(ctx: Acting, launchId: Id<"marketingLaunches">, name: string, brief: LaunchBrief, channel: Channel, area: { postalCodes: string[]; cities: string[] }, dailyCents: number, photo?: string): Promise<Id<"marketingCampaigns">> {
  const campaignId = await createCampaignFor(ctx, { name: `${name} · ${channelName(channel).split(",")[0]}`, goal: brief.goal, serviceKind: brief.serviceKind, channel });
  const campaign = (await ctx.db.get(campaignId))!;
  const version = (await versionOf(ctx, campaign, campaign.currentVersionId))!;
  const facts = await factsFor(ctx, brief, channel);
  const stages: Stages = {
    ...version.stages,
    goal: { ...version.stages.goal, goal: brief.goal, serviceKind: brief.serviceKind, serviceKeys: brief.serviceKeys },
    audience: { ...version.stages.audience, ...area },
    channel: { channel, destinationUrl: channel === "meta_lead_form" ? "" : brief.destination.url, dailyBudgetCents: dailyCents, startOn: brief.startOn, endOn: brief.endOn, notes: "" },
    creative: { ...version.stages.creative, assetIds: channel.startsWith("meta") && photo ? [photo] : [] },
  };
  await writeStages(ctx, version, { ...stages, ...composeStages(stages, facts) }, false);
  await ctx.db.patch(campaignId, { launchId, updatedAt: Date.now() });
  return campaignId;
}
async function factsFor(ctx: Ctx & { company: Doc<"companies"> }, brief: LaunchBrief, channel: Channel) {
  const [services, setup] = await Promise.all([servicesOf(ctx, ctx.company._id), setupOf(ctx, ctx.company._id)]);
  const service = services.find((s) => brief.serviceKeys.includes(s.key));
  return { company: ctx.company.name, kind: brief.serviceKind, service: service?.name ?? "", fromCents: service?.fromCents ?? null, place: brief.place ?? null, claims: setup?.claims ?? [], asks: channel === "meta_lead_form" ? ("form" as const) : asksFor(brief.serviceKind, brief.destination) };
}
async function writeStages(ctx: MutationCtx, version: Doc<"marketingCampaignVersions">, stages: Stages, person: boolean) {
  const now = Date.now();
  const clean = Object.fromEntries((Object.keys(stages) as (keyof Stages)[]).map((stage) => [stage, cleanStage(stage, stages[stage] as never)])) as Stages;
  const mark = { state: person ? ("edited" as const) : ("drafted" as const), by: person ? ("person" as const) : ("agent" as const), at: now };
  const marks = { ...version.marks };
  for (const stage of Object.keys(stages) as (keyof Stages)[]) if (stage !== "review" && JSON.stringify(clean[stage]) !== JSON.stringify(version.stages[stage])) marks[stage] = marks[stage].state === "edited" ? { ...marks[stage], at: now } : mark;
  await ctx.db.patch(version._id, { stages: clean, marks, revision: version.revision + 1, updatedAt: now });
}

// ── Versions ─────────────────────────────────────────────────────────────────────────────────────

type Shown = { channel?: Channel; field: string; label: string; value: string };
/** Everything the owner can see changed, as text: what two versions are compared by. */
function shownOf(brief: LaunchBrief, channels: { channel: Channel; stages: Stages; target?: AdTarget }[]): Shown[] {
  const days = isDay(brief.startOn) && isDay(brief.endOn) ? dayCount(brief.startOn, brief.endOn) : 0;
  const budget = planned(channels.map((c) => ({ channel: c.channel, dailyCents: c.stages.channel.dailyBudgetCents ?? 0 })), days);
  const out: Shown[] = [
    { field: "kind", label: "Work", value: SERVICE_KIND_WORDS[brief.serviceKind] },
    { field: "channels", label: "Where it runs", value: channels.map((c) => channelName(c.channel)).join(" and ") },
    { field: "dates", label: "Dates", value: `${dayWords(brief.startOn)} to ${dayWords(brief.endOn)}` },
    { field: "total", label: "Planned total", value: usd(budget.totalCents) },
    { field: "limit", label: "Kind of budget", value: brief.hardLimit ? "A maximum the ad platform enforces" : "A daily average" },
    { field: "capacity", label: "Goal", value: brief.capacityGoal ? `${brief.capacityGoal} new clients` : "None set" },
    { field: "destination", label: "Where people go", value: brief.destination.label },
    { field: "creative", label: "Ad from your set", value: brief.creative ? (brief.creative.pick ? `Version ${brief.creative.pick.number}, ${SIZE_SPECS[brief.creative.pick.size].label.toLowerCase()} size` : "A set, with no ad picked") : "None" },
  ];
  for (const { channel, stages: s, target } of channels) {
    const add = (field: string, label: string, value: string) => out.push({ channel, field, label, value });
    add("daily", "A day", usd(s.channel.dailyBudgetCents ?? 0));
    add("area", "Area", [...s.audience.cities, ...s.audience.postalCodes].join(", ") || "None");
    add("headlines", s.creative.headlines.length > 1 ? "Headlines" : "Headline", s.creative.headlines.join(" · "));
    add("descriptions", "Description", s.creative.descriptions.join(" · "));
    if (channel === "google_search") {
      add("keywords", "Searches", s.creative.keywords.join(", "));
      add("negatives", "Excluded searches", s.creative.negativeKeywords.join(", ") || "None");
    } else {
      add("text", "Text", s.creative.primaryTexts[0] ?? "");
      add("photo", "Photo", s.creative.assetIds[0] ?? "None");
    }
    add("account", "Ad account", target?.accountId ? maskedId(target.accountId) : "The usual one");
    if (target?.pageId || target?.formId) add("page", "Page and form", [target.pageId, target.formId].filter(Boolean).join(" "));
  }
  return out;
}
export function changesBetween(before: Shown[], after: Shown[]): LaunchChange[] {
  const key = (s: Shown) => `${s.channel ?? ""}.${s.field}`;
  const had = new Map(before.map((s) => [key(s), s]));
  return after.flatMap((s) => {
    const was = had.get(key(s));
    // A channel just added is said once, by "Where it runs".
    if (!was || was.value === s.value) return [];
    const photo = s.field === "photo" || s.field === "page";
    return [{ ...(s.channel ? { channel: s.channel } : {}), field: s.field, label: s.label, before: (photo ? "The one before" : was.value).slice(0, 500), after: (photo ? "Changed" : s.value).slice(0, 500) }];
  });
}

/** Keeps the launch as it is now as its newest version, with what changed since the one before. */
export async function saveVersion(ctx: Acting, launch: Launch, note: string, changes: LaunchChange[]) {
  const channels = await channelsOf(ctx, launch);
  const now = Date.now();
  await ctx.db.insert("marketingLaunchVersions", { companyId: launch.companyId, launchId: launch._id, number: launch.version + 1, brief: launch.brief, channels: channels.map((c) => ({ channel: c.channel, campaignId: c.campaign._id, stages: c.version.stages, ...(c.campaign.target ? { target: c.campaign.target } : {}) })), setAside: launch.setAside, locks: launch.locks, note: note.slice(0, 200), changes: changes.slice(0, 40), by: ctx.member._id, createdAt: now });
  await ctx.db.patch(launch._id, { version: launch.version + 1, updatedAt: now });
}
export const launchVersion = (ctx: Ctx, launch: Pick<Launch, "companyId" | "_id">, number: number) => ctx.db.query("marketingLaunchVersions").withIndex("by_launch_number", (q) => q.eq("companyId", launch.companyId).eq("launchId", launch._id).eq("number", number)).first();

const shownNow = async (ctx: Ctx, launch: Launch) => shownOf(launch.brief, (await channelsOf(ctx, launch)).map((c) => ({ channel: c.channel, stages: c.version.stages, target: c.campaign.target })));
/** Whether any of its campaigns has ever been on. One that ran keeps what it ran as. */
export const hasRun = (channels: readonly Channeled[]) => channels.some((c) => c.campaign.execution?.everRan);

function requireEditable(launch: Launch, channels: readonly Channeled[]) {
  if (launch.state !== "open") throw userError("This launch has ended. Reuse it to plan it again with new dates.");
  if (hasRun(channels)) throw userError("These ads have already run. Change their budget on this page, or reuse the launch to change anything else.");
  if (channels.some((c) => c.campaign.execution?.state === "creating")) throw userError("Selestial is preparing these ads right now. Try again in a minute.");
}

// ── Changing ─────────────────────────────────────────────────────────────────────────────────────

export type LaunchEdit =
  | Edit
  | { op: "target"; channel: Channel; target: AdTarget }
  /** The creative set these ads come from. Choosing one changes nothing that runs until an ad is picked from it. */
  | { op: "creative_set"; setId: Id<"marketingCreativeSets"> | null }
  /** One approved ad of that set, in one size: its picture and its words, together. */
  | { op: "creative"; itemId: Id<"marketingCreativeItems">; revisionId: Id<"marketingCreativeRevisions">; size: Size };

/**
 * Changes only what was asked, everywhere it belongs, and keeps the version before. Words a person wrote stay as they
 * wrote them. An approved plan that changes needs approving again; nothing already prepared is touched until then.
 */
export async function editLaunch(ctx: Acting, launch: Launch, edits: LaunchEdit[], note?: string): Promise<{ changes: LaunchChange[]; version: number }> {
  requireLaunches(ctx.company);
  let channels = await channelsOf(ctx, launch);
  requireEditable(launch, channels);
  if (!edits.length) throw userError("Say what to change.");
  const before = shownOf(launch.brief, channels.map((c) => ({ channel: c.channel, stages: c.version.stages, target: c.campaign.target })));
  const today = dayIn(Date.now(), ctx.company.timezone);
  let brief: LaunchBrief = { ...launch.brief, questions: [...launch.brief.questions], notes: [...launch.brief.notes] };
  const locks = new Set(launch.locks);
  let setAside = [...launch.setAside];
  const stages = new Map<string, Stages>(channels.map((c) => [c.campaign._id, structuredClone(c.version.stages)]));
  const targets = new Map<string, AdTarget>();
  const of = (channel?: Channel) => channels.filter((c) => !channel || c.channel === channel || (channel.startsWith("meta") && c.channel.startsWith("meta")));
  const budgets = () => channels.map((c) => stages.get(c.campaign._id)!.channel.dailyBudgetCents ?? 0);
  const share = (dailyCents: number, weights = budgets()) => {
    const parts = divide(dailyCents, weights.some((w) => w > 0) ? weights : defaultWeights(channels.map((c) => c.channel)));
    channels.forEach((c, i) => (stages.get(c.campaign._id)!.channel.dailyBudgetCents = parts[i]));
    brief.dailyCents = dailyCents;
  };
  const days = () => dayCount(brief.startOn, brief.endOn);
  const redate = () => {
    if (brief.askedTotalCents !== undefined) share(dailyFromTotal(brief.askedTotalCents, days()));
    for (const s of stages.values()) Object.assign(s.channel, { startOn: brief.startOn, endOn: brief.endOn });
  };
  /** The words again from approved facts, except the parts a person wrote. */
  const rewrite = async () => {
    for (const c of channels) {
      const s = stages.get(c.campaign._id)!;
      const fresh = composeStages({ ...s, goal: { ...s.goal, goal: brief.goal, serviceKind: brief.serviceKind, serviceKeys: brief.serviceKeys } }, await factsFor(ctx, brief, c.channel));
      const kept = (field: string) => locks.has(lockOf(c.channel, field));
      stages.set(c.campaign._id, { ...s, ...fresh, creative: { ...fresh.creative, assetIds: s.creative.assetIds, ...(kept("headlines") ? { headlines: s.creative.headlines } : {}), ...(kept("descriptions") ? { descriptions: s.creative.descriptions } : {}), ...(kept("text") ? { primaryTexts: s.creative.primaryTexts } : {}), ...(kept("keywords") ? { keywords: s.creative.keywords } : {}), ...(kept("negatives") ? { negativeKeywords: s.creative.negativeKeywords } : {}), ...(kept("cta") ? { cta: s.creative.cta } : {}) } });
    }
  };
  /** Takes out the ad picked from a set: its picture, which has its words on it, and the words beside it. A photo is chosen again by a person. */
  const unpick = async () => {
    if (!brief.creative?.pick) return;
    brief.creative = { setId: brief.creative.setId };
    for (const c of channels) {
      if (!c.channel.startsWith("meta")) continue;
      for (const field of ["headlines", "text", "descriptions", "cta"]) locks.delete(lockOf(c.channel, field));
      stages.get(c.campaign._id)!.creative.assetIds = [];
    }
    await rewrite();
  };
  const answered = (id: string) => (brief.questions = brief.questions.filter((q) => q.id !== id));

  for (const raw of edits) {
    let edit = raw;
    if (edit.op === "answer") {
      const { id, option } = edit;
      const question = brief.questions.find((q) => q.id === id);
      if (!question?.options.some((o) => o.id === option)) throw userError("That question was already answered.");
      answered(id);
      const [basis, amount] = option.split(":");
      if (id === "amount") edit = basis === "daily" ? { op: "daily", cents: Number(amount) } : { op: "total", cents: Number(amount) };
      else if (id === "end") edit = { op: "dates", endOn: option };
      else if (id === "capacity") edit = { op: "dates", startOn: option, days: days() };
      else if (id === "kind") edit = { op: "kind", kind: option as ServiceKind };
    }
    switch (edit.op) {
      case "channels": {
        const wanted = [...new Set(edit.channels)].map((c): Channel => (c === "google" ? "google_search" : c === "meta_form" ? "meta_lead_form" : "meta_to_booking"));
        if (!wanted.length) throw userError("Choose at least one place to run it.");
        if (wanted.filter((c) => c.startsWith("meta")).length > 1) throw userError("Choose one way for Facebook and Instagram: your page, or an instant form.");
        const area = { postalCodes: stages.values().next().value?.audience.postalCodes ?? [], cities: stages.values().next().value?.audience.cities ?? [] };
        const total = brief.dailyCents;
        const photo = (await adPhotos(ctx, ctx.companyId, 1))[0]?.id;
        const next: Channeled[] = [];
        for (const channel of wanted) {
          const here = channels.find((c) => c.channel === channel);
          if (here) {
            next.push(here);
            continue;
          }
          // One taken out earlier comes back with its words. A lead form and a page are different campaigns: never one turned into the other.
          const aside = setAside.find((c) => c.channel === channel);
          const campaignId = aside?.campaignId ?? (await addChannel(ctx, launch._id, launch.name, brief, channel, area, 100, photo));
          const campaign = (await ctx.db.get(campaignId))!;
          const version = (await versionOf(ctx, campaign, campaign.currentVersionId))!;
          const s = structuredClone(version.stages);
          s.audience = { ...s.audience, ...area };
          Object.assign(s.channel, { startOn: brief.startOn, endOn: brief.endOn, destinationUrl: channel === "meta_lead_form" ? "" : brief.destination.url });
          stages.set(campaignId, s);
          next.push({ channel, campaign, version });
        }
        const gone = channels.filter((c) => !next.some((n) => n.campaign._id === c.campaign._id));
        setAside = [...setAside.filter((c) => !next.some((n) => n.campaign._id === c.campaignId)), ...gone.map((c) => ({ channel: c.channel, campaignId: c.campaign._id }))];
        // What is taken out keeps its words too.
        for (const c of gone) stages.delete(c.campaign._id);
        const sameSet = next.length === channels.length && !gone.length;
        channels = next;
        if (!sameSet) share(total, defaultWeights(wanted));
        break;
      }
      case "area": {
        const setup = await setupOf(ctx, ctx.companyId);
        const served = businessSettingsOf(ctx.company).serviceAreas;
        let postalCodes = [...new Set(edit.postalCodes)];
        const cities: string[] = [];
        for (const city of edit.cities) {
          const mine = await placeZips(ctx, ctx.companyId, city, served);
          // Named places become the company's own ZIP codes there when its records show them; else the place itself, exactly.
          if (served.length && mine.zips.length >= 2) postalCodes = [...new Set([...postalCodes, ...mine.zips])];
          else cities.push(await withState(ctx, ctx.companyId, city, setup?.cities ?? []));
        }
        if (!postalCodes.length && !cities.length) throw userError("Name a city or ZIP code.");
        for (const s of stages.values()) s.audience = { ...s.audience, postalCodes, cities };
        brief.place = edit.cities.length ? line(edit.cities.join(" and "), 80) : brief.place;
        brief.notes = brief.notes.filter((n) => !/ZIP code/.test(n));
        if (edit.cities.length) await rewrite();
        break;
      }
      case "total":
        if (!(edit.cents > 0)) throw userError("Give the total in dollars.");
        brief.askedTotalCents = Math.round(edit.cents);
        share(dailyFromTotal(brief.askedTotalCents, days()));
        answered("amount");
        break;
      case "daily": {
        if (!(edit.cents > 0)) throw userError("Give the daily amount in dollars.");
        delete brief.askedTotalCents;
        answered("amount");
        const one = edit.channel ? of(edit.channel) : [];
        if (edit.channel && !one.length) throw userError(`${channelName(edit.channel)} isn't in this plan.`);
        if (one.length) {
          stages.get(one[0].campaign._id)!.channel.dailyBudgetCents = Math.round(edit.cents);
          brief.dailyCents = budgets().reduce((sum, c) => sum + c, 0);
        } else share(Math.round(edit.cents));
        break;
      }
      case "dates": {
        const length = edit.days ?? (edit.endOn ? 0 : days());
        const startOn = edit.startOn ?? brief.startOn;
        const endOn = edit.endOn ?? addDays(startOn, Math.max(1, length) - 1);
        if (!isDay(startOn) || !isDay(endOn)) throw userError("Choose the first and last day.");
        if (startOn < today) throw userError("That first day has passed. Choose today or later.");
        if (endOn < startOn) throw userError("The last day is before the first.");
        Object.assign(brief, { startOn, endOn });
        brief.notes = brief.notes.filter((n) => !/^(It starts|You didn't say how long)/.test(n));
        answered("end");
        redate();
        break;
      }
      case "hard_limit":
        brief.hardLimit = edit.on;
        break;
      case "no_offer":
        // The service itself, at its published price. Words a person wrote are kept, so say so if they still offer something.
        await rewrite();
        break;
      case "photo": {
        const metas = of("meta_to_booking");
        if (!metas.length) throw userError("Google Search ads have no photo. Add Facebook and Instagram to use one.");
        const photos = await adPhotos(ctx, ctx.companyId, 200);
        const { assetId, words } = edit;
        const wanted = (words ?? "").toLowerCase().split(/\s+/).filter((w) => w.length > 2);
        const found = assetId ? photos.find((p) => p.id === assetId) : photos.find((p) => wanted.length > 0 && wanted.every((w) => p.label.toLowerCase().includes(w)));
        if (!found) throw userError(assetId ? "That photo isn't approved for ads. Approve it in Creative Studio first." : `No photo approved for ads is called "${line(words, 60)}". Approve it in Creative Studio, or choose another here.`);
        for (const c of metas) stages.get(c.campaign._id)!.creative.assetIds = [found.id];
        // A photo on its own takes the picked ad's place. The words stay as they are now, as this launch's own.
        if (brief.creative?.pick) brief.creative = { setId: brief.creative.setId };
        break;
      }
      case "creative_set": {
        if (edit.setId === null) {
          await unpick();
          delete brief.creative;
          break;
        }
        const set = await ctx.db.get(edit.setId);
        if (!set || set.companyId !== ctx.companyId || set.state !== "open") throw userError("That creative set isn't here any more.", "not_found");
        if (brief.creative?.setId === set._id) break;
        await unpick();
        brief.creative = { setId: set._id };
        break;
      }
      case "creative": {
        const metas = of("meta_to_booking");
        if (!metas.length) throw userError("Google Search ads are words only. Add Facebook and Instagram to run a picture, or download the set.");
        const set = brief.creative ? await ctx.db.get(brief.creative.setId) : null;
        const item = await ctx.db.get(edit.itemId);
        if (!set || set.companyId !== ctx.companyId || !item || item.companyId !== ctx.companyId || item.setId !== set._id || item.removedAt !== undefined) throw userError("Choose the creative set first, then the ad.", "not_found");
        const s = await standingOf(ctx, { company: ctx.company, set, item, facts: await setFacts(ctx, ctx.company, set.brief) });
        const { revisionId, size } = edit;
        if (!s.revision || s.revision._id !== revisionId) throw userError("That ad changed since you opened this. Look at the latest, then pick it.", "conflict");
        const file = s.direct.find((f) => f.size === size);
        if (!s.approved || !file) throw userError(s.approved ? "Selestial can launch a single picture in the square size. Download this one instead." : `That ad isn't ready: ${(s.problems[0]?.words ?? s.standingWords).replace(/\.$/, "").toLowerCase()}.`);
        const assetId = file.render!.assetIds[0];
        const c = s.content!;
        for (const m of metas) {
          // The button was approved with the rest. It is never changed here to fit.
          if (m.channel === "meta_lead_form" && !LEAD_FORM_CTAS.includes(c.cta)) throw userError("Meta doesn't offer that button on an instant form. Change the ad's button to Get quote, Learn more or Sign up in the set, then approve it again.");
          const creative = stages.get(m.campaign._id)!.creative;
          Object.assign(creative, { assetIds: [assetId], headlines: [c.headline], primaryTexts: [c.primaryText], descriptions: c.description ? [c.description] : [], cta: c.cta });
          for (const field of ["headlines", "text", "descriptions", "cta"]) locks.add(lockOf(m.channel, field));
        }
        brief.creative = { setId: set._id, pick: { itemId: item._id, revisionId, number: s.revision.number, size, assetId, at: Date.now() } };
        for (const m of metas) {
          const wrong = await pickProblem(ctx, ctx.company, brief, m.channel);
          if (wrong) throw userError(wrong);
        }
        break;
      }
      case "words": {
        const { channel, field, index, value } = edit;
        const targetsOf = channel ? of(channel) : field === "text" ? of("meta_to_booking") : channels.slice(0, 1);
        if (!targetsOf.length) throw userError(channel ? `${channelName(channel)} isn't in this plan.` : "Google Search ads have headlines and descriptions, no text.");
        const text = field === "text" ? value.trim().slice(0, 2200) : line(value, 255);
        if (!text) throw userError("Write the words first.");
        for (const c of targetsOf) {
          const s = stages.get(c.campaign._id)!;
          const list = field === "headline" ? s.creative.headlines : field === "description" ? s.creative.descriptions : s.creative.primaryTexts;
          const limit = c.channel === "google_search" ? (field === "headline" ? 30 : 90) : null;
          if (limit && text.length > limit) throw userError(`Google allows ${limit} characters here. That is ${text.length}.`);
          list[Math.min(Math.max(0, index), list.length)] = text;
          locks.add(lockOf(c.channel, field === "headline" ? "headlines" : field === "description" ? "descriptions" : "text"));
          if (brief.creative?.pick && c.channel.startsWith("meta")) brief.creative = { ...brief.creative, pick: { ...brief.creative.pick, edited: true } };
        }
        break;
      }
      case "keywords": {
        const google = of("google_search")[0];
        if (!google) throw userError("Google Search isn't in this plan.");
        const s = stages.get(google.campaign._id)!;
        if (edit.keywords) {
          s.creative.keywords = edit.keywords;
          locks.add(lockOf("google_search", "keywords"));
        }
        if (edit.negatives) {
          s.creative.negativeKeywords = edit.negatives;
          locks.add(lockOf("google_search", "negatives"));
        }
        break;
      }
      case "capacity":
        brief.capacityGoal = Math.max(1, Math.min(500, Math.round(edit.count)));
        break;
      case "kind": {
        const services = await servicesOf(ctx, ctx.companyId);
        const service = services.find((s) => kindsFromServices([s]).includes((edit as { kind: ServiceKind }).kind));
        const page = await pageFor(ctx, ctx.companyId, edit.kind);
        brief = { ...brief, serviceKind: edit.kind, goal: GOAL_FOR[edit.kind], serviceKeys: service ? [service.key] : [], ...(page ? { destination: { kind: "booking_page" as const, ...page } } : {}) };
        answered("kind");
        // An ad about one kind of work doesn't run for another.
        await unpick();
        for (const c of channels) if (c.channel !== "meta_lead_form") stages.get(c.campaign._id)!.channel.destinationUrl = brief.destination.url;
        await rewrite();
        break;
      }
      case "destination": {
        const page = edit.kind === "booking_page" ? await pageFor(ctx, ctx.companyId, brief.serviceKind) : null;
        const url = page?.url ?? line(edit.url, 500);
        if (!/^https:\/\/[^\s/]+\.[^\s]+$/.test(url)) throw userError(edit.kind === "booking_page" ? "You have no published Selestial page for this work yet." : "Give the full https:// address people should land on.");
        brief.destination = page ? { kind: "booking_page", ...page } : { kind: "website", url, label: new URL(url).hostname.replace(/^www\./, "") };
        for (const c of channels) if (c.channel !== "meta_lead_form") stages.get(c.campaign._id)!.channel.destinationUrl = brief.destination.url;
        break;
      }
      case "target": {
        const { channel, target } = edit;
        const c = of(channel)[0];
        const platform = c ? adPlatformOf(c.channel) : null;
        if (!c || !platform) throw userError(`${channelName(channel)} isn't in this plan.`);
        await checkTarget(ctx, platform, target);
        targets.set(c.campaign._id, { ...(c.campaign.target ?? {}), ...targets.get(c.campaign._id), ...target });
        break;
      }
    }
  }

  // Written only when everything asked for could be done. An approved version is never changed: a new one starts from it.
  for (const c of channels) {
    const next = stages.get(c.campaign._id)!;
    const target = targets.get(c.campaign._id);
    if (target) await ctx.db.patch(c.campaign._id, { target, updatedAt: Date.now() });
    if (JSON.stringify(next) === JSON.stringify(c.version.stages)) continue;
    const campaign = (await ctx.db.get(c.campaign._id))!;
    await writeStages(ctx, await editableVersion(ctx, campaign, ctx.member._id, "copy"), next, edits.some((e) => e.op === "words" || e.op === "keywords"));
    if (campaign.goal !== next.goal.goal || campaign.serviceKind !== next.goal.serviceKind) await ctx.db.patch(campaign._id, { goal: next.goal.goal, serviceKind: next.goal.serviceKind });
  }
  await ctx.db.patch(launch._id, { brief, channels: channels.map((c) => ({ channel: c.channel, campaignId: c.campaign._id })), setAside, locks: [...locks], updatedAt: Date.now() });
  const saved = (await ctx.db.get(launch._id))!;
  const changes = changesBetween(before, await shownNow(ctx, saved));
  await saveVersion(ctx, saved, note ? line(note, 200) : "Changed.", changes);
  return { changes, version: saved.version + 1 };
}

/** An account, Page, Instagram account or form counts only when it is one the company connected. */
async function checkTarget(ctx: Ctx & { companyId: Id<"companies"> }, platform: AdPlatform, target: AdTarget) {
  if (platform === "google") {
    if (!target.accountId || !(await googleAccounts(ctx, ctx.companyId)).some((r) => r.externalId.replace(/-/g, "") === target.accountId)) throw userError("Choose one of the Google Ads accounts you connected.");
    return;
  }
  // The ad account and Page are chosen when Meta is connected, in one place for everything Marketing does there.
  if (target.accountId && (await liveGrant(ctx, ctx.companyId, "ads"))?.assetId !== target.accountId) throw userError("That isn't the Meta ad account you connected. Change it in Ad accounts.");
  const page = await metaPageOf(ctx, ctx.companyId, false);
  if (target.pageId && page?.id !== target.pageId) throw userError("That isn't the Page you connected. Change it in Ad accounts.");
  if (target.instagramId && page?.instagramId !== target.instagramId) throw userError("That Instagram account isn't linked to the Page you connected.");
  if (target.formId && !(page && (await leadFormsOf(ctx, ctx.companyId, page.id)).some((f) => f.formId === target.formId))) throw userError("Choose one of your forms whose leads already go to Sales.");
}

/** Goes back to how an earlier version was, as a new version, so nothing in between is lost. */
export async function restoreLaunch(ctx: Acting, launch: Launch, number: number) {
  const channels = await channelsOf(ctx, launch);
  requireEditable(launch, channels);
  const wanted = await launchVersion(ctx, launch, number);
  if (!wanted) throw userError("Not found.", "not_found");
  const before = await shownNow(ctx, launch);
  for (const c of wanted.channels) {
    const campaign = await ctx.db.get(c.campaignId);
    if (!campaign || campaign.companyId !== launch.companyId) continue;
    await ctx.db.patch(campaign._id, { target: c.target });
    const current = await versionOf(ctx, campaign, campaign.currentVersionId);
    if (current && JSON.stringify(current.stages) !== JSON.stringify(c.stages)) await writeStages(ctx, await editableVersion(ctx, campaign, ctx.member._id, "copy"), c.stages, false);
  }
  const kept = new Set(wanted.channels.map((c) => c.campaignId));
  const others = [...launch.channels, ...launch.setAside].filter((c, i, all) => !kept.has(c.campaignId) && all.findIndex((x) => x.campaignId === c.campaignId) === i);
  await ctx.db.patch(launch._id, { brief: wanted.brief, channels: wanted.channels.map(({ channel, campaignId }) => ({ channel, campaignId })), setAside: others, locks: wanted.locks, updatedAt: Date.now() });
  const saved = (await ctx.db.get(launch._id))!;
  await saveVersion(ctx, saved, `Back to version ${number}.`, changesBetween(before, await shownNow(ctx, saved)));
}

// ── What is approved ─────────────────────────────────────────────────────────────────────────────

export type Told = { channel: Channel; campaign: Doc<"marketingCampaigns">; version: Doc<"marketingCampaignVersions">; result: { ok: true; instructions: Instructions } | { ok: false; problems: string[] } };
/** Every channel as its platform will be told it, and the one fingerprint an approval is bound to. */
export async function plannedInstructions(ctx: Ctx, launch: Launch): Promise<{ channels: Told[]; key: string }> {
  const channels: Told[] = [];
  for (const c of await channelsOf(ctx, launch)) channels.push({ ...c, result: await instructionsOf(ctx, c.campaign, c.version) });
  const key = await hashToken(fingerprintOf({ launch: launch._id, channels: channels.map((c) => ({ campaign: c.campaign._id, told: c.result.ok ? c.result.instructions : c.result.problems })) }));
  return { channels, key };
}

// ── Ready for what ───────────────────────────────────────────────────────────────────────────────

/** ok, blocked: it can't go on until this is fixed. unknown: the platform hasn't said, and that is what is shown. */
export type Check = { id: string; label: string; state: "ok" | "blocked" | "unknown" | "warn"; words: string; stops: "draft" | "prepare" | "spend" | null; fix?: { label: string; href?: string; action?: "choose_account" | "choose_form" | "choose_photo" | "check_again" | "edit" } };
/** Where Meta is set up: one place for every permission, and one for the forms (docs/marketing/04-meta-ads.md). */
const META_SETUP = "/app/agents/marketing/results?view=connections";
const LEAD_FORMS = "/app/agents/marketing/results?view=forms";
export type Readiness = { platform: AdPlatform; checks: Check[]; draft: boolean; prepare: boolean; spend: boolean };

/** One channel's checks. Each names what it stops: an unknown never reads as ready, and never hides as a failure. */
export async function readinessOf(ctx: Ctx, company: Doc<"companies">, launch: Launch, told: Told): Promise<Readiness> {
  const { channel, campaign, version } = told;
  const platform = adPlatformOf(channel)!;
  const checks: Check[] = [];
  const add = (check: Check) => checks.push(check);
  const agent = agentState(company);
  add(agent.ok || agent.code === "paused" ? { id: "plan", label: "Your plan", state: "ok", words: agent.ok ? "Marketing is included." : "Marketing is paused. You can still launch this yourself.", stops: null } : { id: "plan", label: "Your plan", state: "blocked", words: agent.reason, stops: "prepare" });
  const problems = await problemsFor(ctx, company, version.stages);
  const blocks = problems.filter((p) => p.level === "block");
  const noPhoto = channel.startsWith("meta") && !version.stages.creative.assetIds.length;
  // The instant form is one published in Meta already: its own words aren't written here.
  const real = blocks.filter((p) => !(channel === "meta_lead_form" && /instant form/i.test(p.words)) && !(noPhoto && /image or video/.test(p.words)));
  add(real.length ? { id: "content", label: "The ad", state: "blocked", words: `${STAGE_WORDS[real[0].stage].label}: ${real[0].words}${real.length > 1 ? ` And ${real.length - 1} more.` : ""}`, stops: "prepare", fix: { label: "Fix it", action: "edit" } } : { id: "content", label: "The ad", state: "ok", words: "The words, claims and area follow your rules.", stops: null });
  if (noPhoto) add({ id: "photo", label: "Photo", state: "blocked", words: "Facebook and Instagram ads need a photo approved for ads. Google Search needs none.", stops: "prepare", fix: { label: "Choose a photo", action: "choose_photo" } });
  const pick = launch.brief.creative?.pick;
  // The picture may have been changed since, in the full editor: then it isn't the picked ad any more, and can't be called it.
  const picked = pick && platform === "meta" && version.stages.creative.assetIds[0] !== pick.assetId ? "This campaign's picture isn't the ad you picked any more. Pick it again, or choose another photo." : await pickProblem(ctx, company, launch.brief, channel);
  if (launch.brief.creative?.pick && platform === "meta") add(picked ? { id: "creative", label: "The ad from your set", state: "blocked", words: picked, stops: "prepare", fix: { label: "Pick another", action: "choose_photo" } } : { id: "creative", label: "The ad from your set", state: "ok", words: `Version ${launch.brief.creative.pick.number}, exactly as approved${launch.brief.creative.pick.edited ? ", with the words you changed here" : ""}.`, stops: null });

  const unreachable = await platformReady(ctx, launch.companyId, platform);
  const connect: Check["fix"] = platform === "google" ? { label: "Connect Google Ads", href: "/app/settings/connected-apps?tool=ads" } : { label: "Set up Meta", href: META_SETUP };
  add(unreachable ? { id: "access", label: platform === "google" ? "Google Ads" : "Meta", state: "blocked", words: unreachable, stops: "prepare", fix: /isn't open yet/.test(unreachable) ? undefined : connect } : { id: "access", label: platform === "google" ? "Google Ads" : "Meta", state: "ok", words: "Connected.", stops: null });

  const target = await targetOf(ctx, campaign, platform);
  if (!unreachable) {
    const account = target.accountId ? await ctx.db.query("marketingAdAccounts").withIndex("by_company_account", (q) => q.eq("companyId", launch.companyId).eq("platform", platform).eq("accountId", target.accountId!)).first() : null;
    if (!target.accountId) add({ id: "account", label: "Ad account", state: "blocked", words: "Choose which ad account it runs in.", stops: "prepare", fix: platform === "meta" ? connect : { label: "Choose", action: "choose_account" } });
    else if (account?.standing === "blocked") add({ id: "account", label: "Ad account", state: "blocked", words: account.detail ?? "The ad account can't run ads.", stops: "prepare", fix: { label: "Check again", action: "check_again" } });
    else if (account?.currency && account.currency !== "USD") add({ id: "account", label: "Ad account", state: "blocked", words: `It uses ${account.currency}. Selestial plans budgets in US dollars for now.`, stops: "prepare", fix: { label: "Choose another", action: "choose_account" } });
    else if (account?.standing === "active") add({ id: "account", label: "Ad account", state: "ok", words: `Active${account.currency ? `, in ${account.currency}` : ""}${account.timezone ? `, days on ${account.timezone.replace(/_/g, " ")} time` : ""}.${account.test ? " A test account: its ads never show." : ""}`, stops: null });
    else add({ id: "account", label: "Ad account", state: "unknown", words: account?.problem ? `Couldn't be read: ${account.problem}` : "Not checked yet. It is checked again before anything is made.", stops: null, fix: { label: "Check it", action: "check_again" } });
    const closed = target.accountId && launchMode(launch.companyId) === "test" ? await launchProblem(ctx, campaign, platform) : null;
    if (closed) add({ id: "release", label: "Test run", state: "blocked", words: closed, stops: "prepare", fix: platform === "google" ? (account?.test === false ? { label: "Choose another", action: "choose_account" } : { label: "Check again", action: "check_again" }) : undefined });
    if (account?.timezone && account.timezone !== company.timezone) add({ id: "clock", label: "Clock", state: "warn", words: `The ad account's days run on ${account.timezone.replace(/_/g, " ")} time, not yours. The first and last day follow the account.`, stops: null });
    if (target.accountId) {
      const billing = account?.billing ?? "unknown";
      add(billing === "ready" ? { id: "billing", label: "Payment", state: "ok", words: `${platform === "google" ? "Google" : "Meta"} has a payment method on the account and charges you directly.`, stops: null } : billing === "missing" ? { id: "billing", label: "Payment", state: "blocked", words: "The ad account has no working payment method.", stops: "spend", fix: { label: "Open billing", href: platform === "google" ? "https://ads.google.com/aw/billing/summary" : `https://business.facebook.com/billing_hub/payment_settings?asset_id=${target.accountId}` } } : { id: "billing", label: "Payment", state: "unknown", words: `${platform === "google" ? "Google" : "Meta"} doesn't tell Selestial whether a payment method is set up. If none is, the ads won't show.`, stops: null, fix: { label: "Look in the account", href: platform === "google" ? "https://ads.google.com/aw/billing/summary" : `https://business.facebook.com/billing_hub/payment_settings?asset_id=${target.accountId}` } });
    }
    if (platform === "meta" && !target.pageId) add({ id: "page", label: "Facebook Page", state: "blocked", words: "No Facebook Page is connected for the ad to run as.", stops: "prepare", fix: connect });
  }

  // Where leads go, and whether that is known to work.
  if (channel === "meta_lead_form") {
    // Forms, their questions and their test leads belong to Lead forms, whoever's ad brought the person.
    const page = await metaPageOf(ctx, launch.companyId, true);
    const forms = page ? await leadFormsOf(ctx, launch.companyId, page.id) : [];
    const form = forms.find((f) => f.formId === target.formId);
    const open = (label: string): Check["fix"] => ({ label, href: LEAD_FORMS });
    if (!switchedOnHere("leads") && !(await liveGrant(ctx, launch.companyId, "leads"))?.simulated) add({ id: "leads", label: "Leads to Sales", state: "blocked", words: "Selestial can't receive leads from Meta forms yet. Send people to your page instead.", stops: "prepare" });
    else if (!page) add({ id: "leads", label: "Leads to Sales", state: "blocked", words: "No Facebook Page is connected for receiving leads.", stops: "prepare", fix: open("Connect the Page") });
    else if (!form) add({ id: "leads", label: "Leads to Sales", state: "blocked", words: forms.length ? "Choose which instant form to use." : "No published instant form sends its leads to Sales yet. Choose one in Lead forms, or send people to your page instead.", stops: "prepare", fix: forms.length ? { label: "Choose a form", action: "choose_form" } : open("Open Lead forms") });
    else add(form.provenAt !== undefined ? { id: "leads", label: "Leads to Sales", state: "ok", words: "A lead from this form has arrived. New ones go to Sales.", stops: null } : { id: "leads", label: "Leads to Sales", state: "blocked", words: "Send a test lead first, so you know real ones reach Sales. Nobody is contacted.", stops: "spend", fix: open("Send a test lead") });
  } else {
    const own = (await pageFor(ctx, launch.companyId, launch.brief.serviceKind))?.url ?? (await bookingPageUrl(ctx, launch.companyId));
    const url = version.stages.channel.destinationUrl;
    const origin = linkOrigin();
    const selestial = Boolean(url && origin && url.startsWith(`${origin}/b/`));
    if (!url) add({ id: "leads", label: "Leads to Sales", state: "blocked", words: "There is no page for people to land on. Publish one, or add an address.", stops: "prepare", fix: { label: "Publish a page", href: "/app/agents/sales/booking-forms" } });
    else if (selestial && url === own) add({ id: "leads", label: "Leads to Sales", state: "ok", words: "Your published Selestial page. Requests go to Sales, matched to this ad by its link.", stops: null });
    else if (selestial) add({ id: "leads", label: "Leads to Sales", state: "blocked", words: "That Selestial page isn't published any more.", stops: "prepare", fix: { label: "Use my page", action: "edit" } });
    else {
      const seen = await ctx.db.query("marketingTouches").withIndex("by_campaign", (q) => q.eq("companyId", launch.companyId).eq("campaignId", campaign._id)).first();
      add(seen ? { id: "leads", label: "Leads to Sales", state: "ok", words: "A request from this page has reached Selestial with this ad's link.", stops: null } : { id: "leads", label: "Leads to Sales", state: platform === "meta" ? "blocked" : "warn", words: `Selestial can't confirm that requests from ${launch.brief.destination.label} reach Sales.${own ? " Use your Selestial page to be sure." : ""}`, stops: platform === "meta" ? "spend" : null, ...(own ? { fix: { label: "Use my Selestial page", action: "edit" as const } } : {}) });
    }
  }
  const stops = (at: "draft" | "prepare" | "spend") => checks.some((c) => c.state === "blocked" && c.stops === at);
  return { platform, checks, draft: !stops("draft"), prepare: !stops("draft") && !stops("prepare"), spend: !stops("draft") && !stops("prepare") && !stops("spend") };
}

/** What stops the plan as a whole, whatever the channel. */
export async function wholeProblems(ctx: Ctx, company: Doc<"companies">, launch: Launch, channels: readonly { channel: Channel; campaign: Doc<"marketingCampaigns">; version: Doc<"marketingCampaignVersions"> }[]): Promise<string[]> {
  const currencies: (string | null)[] = [];
  for (const c of channels) {
    const platform = adPlatformOf(c.channel)!;
    const { accountId } = await targetOf(ctx, c.campaign, platform);
    currencies.push(accountId ? ((await ctx.db.query("marketingAdAccounts").withIndex("by_company_account", (q) => q.eq("companyId", launch.companyId).eq("platform", platform).eq("accountId", accountId)).first())?.currency ?? null) : null);
  }
  const out = launch.brief.questions.map((q) => q.words);
  const today = dayIn(Date.now(), company.timezone);
  // Someone may have changed one campaign in the full editor: the plan is one set of dates and one kind of work.
  for (const c of channels) if (c.version.stages.channel.startOn !== launch.brief.startOn || c.version.stages.channel.endOn !== launch.brief.endOn) out.push(`${CHANNEL_WORDS[c.channel]}: its dates aren't this plan's. Set the dates again here.`);
  // Approved and prepared, then read again a day or two later: it can still start today, for the days that are left.
  const approved = launch.approval?.version === launch.version && launch.brief.endOn >= today && launch.brief.startOn < today;
  return [...out, ...planProblems({ rows: channels.map((c) => ({ channel: c.channel, dailyCents: c.version.stages.channel.dailyBudgetCents ?? 0 })), startOn: approved ? today : launch.brief.startOn, endOn: launch.brief.endOn, today, currencies })];
}
