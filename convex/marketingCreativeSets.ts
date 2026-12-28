/**
 * Marketing › Creative Studio › Ad creative sets (docs/marketing/11-ad-creative-sets.md): a saved collection of ads with one
 * brief. The functions behind the screens and behind "Choose creative set" in Launch ads.
 *
 * A set never makes an ad set, a budget or an audience, and nothing here can turn an ad on. Files are made in the browser
 * from the plan the server hands out and are kept as Creative Studio's own assets; each output is one row for good
 * (`marketingCreativeRenders`), so a double press, a retry or a late answer never makes or counts it twice. Making them
 * costs nothing. The two things that do cost credits, new words from Marketing's writer and an AI illustration, go
 * through the same runs, holds and allowance as everywhere else.
 */
import { v } from "convex/values";

import type { Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { queueGeneration } from "./lib/ai/media";
import { pricing } from "./lib/billing/access";
import { entitledBuilders } from "./lib/builders";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { fileUrl, requireAdmitted } from "./lib/files/intake";
import { requireWorkspace, workspaceState } from "./lib/marketing/access";
import { launchable, MOST_ADS, PRESET_SPECS, PRESETS, SIZE_SPECS, SIZES, STYLE_SPECS, STYLES, treatmentOf, TREATMENTS, validTreatment, type Size } from "./lib/marketing/creative/catalog";
import { anotherHook, captionsOf, cleanContent, draftContent, editedValidator, setBriefValidator, type Content, type SetBrief } from "./lib/marketing/creative/content";
import { addItems, approvalKey, availability, briefAsks, briefFor, brandOf, countRows, disclosureOf, draftMissing, evidenceOf, factsOf, itemsOf, launchRows, ownedSet, presetRows, quoteOf, quotesOf, RENDER_LEASE_MS, revisionOf, serviceRows, setPath, standingOf, writeRevision, type Acting, type CreativeSet, type Item, type Standing } from "./lib/marketing/creative/sets";
import { drafterConfigured } from "./lib/marketing/drafter";
import { channelsOf } from "./lib/marketing/launches";
import { setupOf } from "./lib/marketing/records";
import { startCreativeWords } from "./lib/marketing/runs";
import { META_CTA_WORDS } from "./lib/marketing/spec";
import { isManager } from "./lib/roles";
import { literals } from "./lib/statuses";
import { text } from "./lib/text";
import { freshUpload } from "./lib/uploads";
import { resultsOf } from "./marketingLaunches";

const { companyQuery, managerMutation } = entitledBuilders({ agent: "marketing" });

const mixRow = v.object({ style: literals(STYLES), treatment: literals(TREATMENTS) });
const sizesValidator = v.array(literals(SIZES));
const orderedSizes = (sizes: readonly Size[]): Size[] => SIZES.filter((s) => sizes.includes(s));

// ── What can be picked ───────────────────────────────────────────────────────────────────────────

/** The first screen: every style with what it needs here and now, the starting mixes, and what was started before. */
export const studio = companyQuery({
  args: { launchId: v.optional(v.id("marketingLaunches")) },
  handler: async (ctx, args) => {
    const launch = args.launchId ? await ctx.db.get(args.launchId) : null;
    const mine = launch && launch.companyId === ctx.companyId ? launch : null;
    const [evidence, services, setup] = await Promise.all([evidenceOf(ctx, ctx.companyId), serviceRows(ctx, ctx.companyId), setupOf(ctx, ctx.companyId)]);
    const rows = await ctx.db.query("marketingCreativeSets").withIndex("by_company_updated", (q) => q.eq("companyId", ctx.companyId).eq("state", "open")).order("desc").take(12);
    const sets = [];
    for (const set of rows) {
      const items = await itemsOf(ctx, set);
      if (items.length) sets.push({ id: set._id, name: set.name, ads: items.length, drafted: items.some((i) => i.revisionId), styles: items.map((i) => i.style), updatedAt: set.updatedAt });
    }
    const presets = (await ctx.db.query("marketingCreativePresets").withIndex("by_company_created", (q) => q.eq("companyId", ctx.companyId)).order("desc").take(50)).filter((p) => p.archivedAt === undefined);
    const state = workspaceState(ctx.company);
    return {
      styles: STYLES.map((id) => ({ id, ways: STYLE_SPECS[id].treatments.map((t) => ({ id: t.id, ...availability(t.need, evidence) })) })),
      bundles: presetRows(services, evidence, mine?.brief.serviceKind ?? setup?.serviceKinds[0] ?? null, mine?.brief.serviceKeys[0] ?? null),
      services: services.map((s) => ({ key: s.key, name: s.name })),
      sets,
      presets: presets.map((p) => ({ id: p._id, name: p.name, mix: p.mix, sizes: p.sizes })),
      launch: mine ? { id: mine._id, name: mine.name } : null,
      brand: await brandOf(ctx, ctx.company),
      can: { edit: isManager(ctx.role) && state.ok },
      reason: state.ok ? null : state.reason,
    };
  },
});

// ── Starting and changing ────────────────────────────────────────────────────────────────────────

/** A saved draft from a choice of ads. Free: nothing is made, and no ad platform is told. */
export const create = managerMutation({
  fullPlan: true,
  args: { mix: v.array(mixRow), sizes: v.optional(sizesValidator), name: v.optional(v.string()), presetKey: v.optional(literals(PRESETS)), presetId: v.optional(v.id("marketingCreativePresets")), launchId: v.optional(v.id("marketingLaunches")), serviceKey: v.optional(v.string()) },
  handler: async (ctx, args) => {
    requireWorkspace(ctx.company);
    if (!args.mix.length || args.mix.length > MOST_ADS) throw userError(`Choose between one and ${MOST_ADS} ads.`);
    const launch = args.launchId ? await ctx.db.get(args.launchId) : null;
    if (args.launchId && (!launch || launch.companyId !== ctx.companyId)) throw userError("Not found.", "not_found");
    const preset = args.presetId ? await ctx.db.get(args.presetId) : null;
    if (args.presetId && (!preset || preset.companyId !== ctx.companyId || preset.archivedAt !== undefined)) throw userError("Not found.", "not_found");
    // Read from today's records: a preset carries choices, never an earlier offer, price or approval.
    const brief = await briefFor(ctx, { launch, serviceKey: args.serviceKey, message: args.presetKey && args.presetKey !== "no_footage" ? PRESET_SPECS[args.presetKey].message : undefined });
    const now = Date.now();
    const sizes = orderedSizes(args.sizes ?? preset?.sizes ?? ["1x1", "9x16"]);
    const name = args.name?.trim() || preset?.name || (args.presetKey ? PRESET_SPECS[args.presetKey].name : launch ? launch.name : await serviceName(ctx, brief));
    const setId = await ctx.db.insert("marketingCreativeSets", { companyId: ctx.companyId, name: text(name, "The name", 80), state: "open", brief, sizes: sizes.length ? sizes : ["1x1"], revision: 1, ...(args.presetKey ? { presetKey: args.presetKey } : {}), ...(preset ? { presetId: preset._id } : {}), ...(launch ? { launchId: launch._id } : {}), createdBy: ctx.member._id, createdAt: now, updatedAt: now });
    await addItems(ctx, (await ctx.db.get(setId))!, args.mix);
    await recordEvent(ctx, { companyId: ctx.companyId, type: "marketing.creative_set_started", actor: byMember(ctx), subject: { table: "marketingCreativeSets", id: setId }, data: { ads: args.mix.length } });
    return { setId, revision: 1 };
  },
});

const serviceName = async (ctx: Acting, brief: SetBrief) => `${(await serviceRows(ctx, ctx.companyId)).find((s) => s.key === brief.serviceKey)?.name ?? "My"} ads`.slice(0, 80);

const op = v.union(
  v.object({ op: v.literal("add"), style: literals(STYLES), treatment: literals(TREATMENTS), count: v.optional(v.number()) }),
  v.object({ op: v.literal("remove"), itemId: v.id("marketingCreativeItems") }),
  v.object({ op: v.literal("move"), itemId: v.id("marketingCreativeItems"), to: v.number() }),
  /** How the same ad is made, or another kind of ad in its place, chosen by a person. */
  v.object({ op: v.literal("swap"), itemId: v.id("marketingCreativeItems"), style: literals(STYLES), treatment: literals(TREATMENTS) }),
  v.object({ op: v.literal("sizes"), sizes: sizesValidator }),
  v.object({ op: v.literal("rename"), name: v.string() }),
  v.object({ op: v.literal("brief"), brief: setBriefValidator }),
  /** `from` is the version on screen: an edit made from an older one is refused. */
  v.object({ op: v.literal("content"), itemId: v.id("marketingCreativeItems"), from: v.id("marketingCreativeRevisions"), content: editedValidator }),
  v.object({ op: v.literal("hook"), itemId: v.id("marketingCreativeItems") }),
  v.object({ op: v.literal("lock"), itemId: v.id("marketingCreativeItems"), on: v.boolean() }),
  v.object({ op: v.literal("duplicate"), itemId: v.id("marketingCreativeItems") }),
  v.object({ op: v.literal("restore"), itemId: v.id("marketingCreativeItems"), number: v.number() }),
  /** First words for the ads that have none. */
  v.object({ op: v.literal("draft") }),
  /** Words again from the brief, for every ad nobody has edited or locked. */
  v.object({ op: v.literal("redraft") }),
);

/** The opening everywhere it is said in one ad, so changing it doesn't leave the old one in a scene or on a card. */
function withHook(c: Content, hook: string): Content {
  const was = c.hook;
  return { ...c, hook, primaryText: was && c.primaryText.startsWith(was) ? `${hook}${c.primaryText.slice(was.length)}` : c.primaryText, scenes: c.scenes.map((s) => ({ ...s, say: s.say === was ? hook : s.say, show: s.show === was ? hook : s.show })), cards: c.cards.map((x) => (x.body === was ? { ...x, body: hook } : x)) };
}

/** What a change withdraws has to be said yes to when it reaches more than the ad being edited. */
const SHARED = new Set(["brief", "sizes", "redraft"]);

/**
 * One or more changes, all or none, against the version on screen. Every edit to an ad's words or files is a new version
 * of that ad only: its siblings, and the version before, stay as they were.
 */
export const change = managerMutation({
  fullPlan: true,
  args: { setId: v.id("marketingCreativeSets"), revision: v.number(), ops: v.array(op), confirm: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    requireWorkspace(ctx.company);
    let set = await ownedSet(ctx, args.setId);
    if (set.state !== "open") throw userError("This set was put away. Restore it to change it.");
    if (set.revision !== args.revision) throw userError("These ads changed since you opened them, here or on another screen. You're now looking at the latest.", "conflict");
    if (!args.ops.length || args.ops.length > 30) throw userError("Say what to change.");
    const shared = args.ops.some((o) => SHARED.has(o.op));
    const before = shared ? await approvedNow(ctx, set) : [];
    const own = async (id: Id<"marketingCreativeItems">): Promise<Item> => {
      const item = await ctx.db.get(id);
      if (!item || item.companyId !== ctx.companyId || item.setId !== set._id || item.removedAt !== undefined) throw userError("That ad isn't in this set any more.", "not_found");
      return item;
    };
    const now = Date.now();
    for (const o of args.ops) {
      switch (o.op) {
        case "add": {
          if (!validTreatment(o.style, o.treatment)) throw userError("That isn't a way to make this kind of ad.");
          await addItems(ctx, set, Array.from({ length: Math.max(1, Math.min(MOST_ADS, Math.round(o.count ?? 1))) }, () => ({ style: o.style, treatment: o.treatment })));
          break;
        }
        case "remove":
          await ctx.db.patch((await own(o.itemId))._id, { removedAt: now, updatedAt: now });
          break;
        case "move": {
          const item = await own(o.itemId);
          const rest = (await itemsOf(ctx, set)).filter((i) => i._id !== item._id);
          rest.splice(Math.max(0, Math.min(rest.length, Math.round(o.to))), 0, item);
          for (const [position, i] of rest.entries()) if (i.position !== position) await ctx.db.patch(i._id, { position });
          break;
        }
        case "swap": {
          const item = await own(o.itemId);
          if (!validTreatment(o.style, o.treatment)) throw userError("That isn't a way to make this kind of ad.");
          const was = await revisionOf(ctx, item, item.revisionId);
          await ctx.db.patch(item._id, { style: o.style, treatment: o.treatment, updatedAt: now });
          if (!was) break;
          const facts = await factsOf(ctx, ctx.company, set.brief);
          const fresh = draftContent({ style: o.style, treatment: o.treatment, brief: set.brief, facts, used: await hooksOf(ctx, set, item._id) });
          // The same ad made another way keeps its words and files. Another kind of ad starts from its own.
          const same = o.style === item.style;
          const c = was.content;
          await writeRevision(ctx, { ...item, style: o.style, treatment: o.treatment }, { content: same ? { ...withHook(fresh, c.hook), line: c.line, primaryText: c.primaryText, headline: c.headline, description: c.description, cta: c.cta, look: c.look, ...(c.photoId ? { photoId: c.photoId } : {}), ...(c.afterId ? { afterId: c.afterId } : {}), ...(c.pair ? { pair: c.pair } : {}), ...(c.quoteId ? { quoteId: c.quoteId } : {}), ...(c.logoId ? { logoId: c.logoId } : {}), ...(c.person ? { person: c.person } : {}) } : fresh, origin: "person", note: `Made as: ${treatmentOf(o.style, o.treatment).label}.`, by: ctx.member._id });
          break;
        }
        case "sizes": {
          const sizes = orderedSizes(o.sizes);
          if (!sizes.length) throw userError("Choose at least one size.");
          await ctx.db.patch(set._id, { sizes });
          break;
        }
        case "rename":
          await ctx.db.patch(set._id, { name: text(o.name, "The name", 80) });
          break;
        case "brief": {
          await ctx.db.patch(set._id, { brief: await checkedBrief(ctx, o.brief) });
          break;
        }
        case "content": {
          const item = await own(o.itemId);
          if (item.revisionId !== o.from) throw userError("This ad changed since you opened it. You're now looking at the latest.", "conflict");
          const was = (await revisionOf(ctx, item, item.revisionId))!;
          // Saying two photos are the same room is a person's word, so who and when are stamped here.
          const { pair, ...said } = o.content;
          const clean = cleanContent(said);
          if (!clean.ok) throw userError(clean.why);
          const rest = clean.content;
          const space = pair?.space.replace(/\s+/g, " ").trim().slice(0, 80);
          const held = was.content.pair;
          const kept = space && rest.photoId && rest.afterId ? (held && held.space === space && held.beforeId === rest.photoId && held.afterId === rest.afterId ? held : { space, beforeId: rest.photoId, afterId: rest.afterId, by: ctx.member._id, at: now }) : undefined;
          const content: Content = { ...rest, ...(kept ? { pair: kept } : {}) };
          if (JSON.stringify(content) === JSON.stringify(was.content)) break;
          await writeRevision(ctx, item, { content, origin: "person", note: "Edited.", by: ctx.member._id });
          break;
        }
        case "hook": {
          const item = await own(o.itemId);
          const was = await revisionOf(ctx, item, item.revisionId);
          if (!was) throw userError("Preview the ads first.");
          const hook = anotherHook(set.brief.serviceKind, [...(await hooksOf(ctx, set)), ...(await pastHooks(ctx, item))]) ?? anotherHook(set.brief.serviceKind, await hooksOf(ctx, set));
          if (!hook) throw userError("Every opening Selestial has for this work is in use. Write your own, or ask Marketing for new words.");
          await writeRevision(ctx, item, { content: withHook(was.content, hook), origin: "person", note: "Another opening.", by: ctx.member._id });
          break;
        }
        case "lock":
          await ctx.db.patch((await own(o.itemId))._id, { locked: o.on, updatedAt: now });
          break;
        case "duplicate": {
          const item = await own(o.itemId);
          const was = await revisionOf(ctx, item, item.revisionId);
          const [id] = await addItems(ctx, set, [{ style: item.style, treatment: item.treatment }]);
          const made = (await ctx.db.get(id))!;
          if (was) await writeRevision(ctx, made, { content: was.content, origin: "person", note: "Copied from another ad in this set.", by: ctx.member._id });
          break;
        }
        case "restore": {
          const item = await own(o.itemId);
          const row = await ctx.db.query("marketingCreativeRevisions").withIndex("by_item_number", (q) => q.eq("companyId", ctx.companyId).eq("itemId", item._id).eq("number", o.number)).first();
          if (!row) throw userError("Not found.", "not_found");
          await ctx.db.patch(item._id, { style: row.style, treatment: row.treatment });
          await writeRevision(ctx, { ...item, style: row.style, treatment: row.treatment }, { content: row.content, origin: "restore", note: `Back to version ${row.number}.`, by: ctx.member._id });
          break;
        }
        case "draft":
          await draftMissing(ctx, set);
          break;
        case "redraft": {
          const facts = await factsOf(ctx, ctx.company, set.brief);
          const used: string[] = [];
          for (const item of await itemsOf(ctx, set)) {
            const was = await revisionOf(ctx, item, item.revisionId);
            if (!was) continue;
            if (item.locked || was.origin !== "draft") {
              used.push(was.content.hook);
              continue;
            }
            const content = draftContent({ style: item.style, treatment: item.treatment, brief: set.brief, facts, used });
            used.push(content.hook);
            const c = was.content;
            await writeRevision(ctx, item, { content: { ...content, look: c.look, ...(c.photoId ? { photoId: c.photoId } : {}), ...(c.afterId ? { afterId: c.afterId } : {}), ...(c.pair ? { pair: c.pair } : {}), ...(c.logoId ? { logoId: c.logoId } : {}) }, origin: "draft", note: "Written again from the brief.", by: ctx.member._id });
          }
          break;
        }
      }
      set = (await ctx.db.get(set._id))!;
    }
    if (before.length) {
      const still = new Set((await approvedNow(ctx, set)).map((a) => a.item._id));
      const lost = before.filter((a) => !still.has(a.item._id));
      if (lost.length && !args.confirm) throw userError(`This withdraws the approval of ${lost.length === 1 ? "one ad" : `${lost.length} ads`}. Say yes to that first.`, "conflict");
      // The offer, the place people go or the words behind them changed: files approved under the old ones can't be picked anywhere.
      for (const a of lost) await unapprove(ctx, a.item, a.assetIds);
    }
    await ctx.db.patch(set._id, { revision: set.revision + 1, updatedAt: Date.now() });
    return { revision: set.revision + 1 };
  },
});

async function hooksOf(ctx: QueryCtx | MutationCtx, set: CreativeSet, except?: Id<"marketingCreativeItems">): Promise<string[]> {
  const out: string[] = [];
  for (const item of await itemsOf(ctx, set)) {
    const hook = item._id === except ? null : (await revisionOf(ctx, item, item.revisionId))?.content.hook;
    if (hook) out.push(hook);
  }
  return out;
}
const pastHooks = async (ctx: MutationCtx, item: Item) => (await ctx.db.query("marketingCreativeRevisions").withIndex("by_item_number", (q) => q.eq("companyId", item.companyId).eq("itemId", item._id)).order("desc").take(30)).map((r) => r.content.hook);

async function approvedNow(ctx: QueryCtx | MutationCtx, set: CreativeSet) {
  const out: { item: Item; assetIds: Id<"mediaAssets">[] }[] = [];
  const company = (await ctx.db.get(set.companyId))!;
  const facts = await factsOf(ctx, company, set.brief);
  for (const item of await itemsOf(ctx, set)) {
    if (!item.approval) continue;
    const s = await standingOf(ctx, { company, set, item, facts });
    if (s.approved) out.push({ item, assetIds: s.assetIds });
  }
  return out;
}
async function unapprove(ctx: MutationCtx, item: Item, assetIds: readonly Id<"mediaAssets">[]) {
  await ctx.db.patch(item._id, { approval: undefined, updatedAt: Date.now() });
  for (const id of assetIds) {
    const asset = await ctx.db.get(id);
    if (asset?.companyId === item.companyId && asset.adApproval?.state === "approved") await ctx.db.patch(id, { adApproval: undefined });
  }
}

async function checkedBrief(ctx: Acting, brief: SetBrief): Promise<SetBrief> {
  const line = (value: string, most: number) => value.replace(/\s+/g, " ").trim().slice(0, most);
  const services = await serviceRows(ctx, ctx.companyId);
  if (brief.serviceKey && !services.some((s) => s.key === brief.serviceKey)) throw userError("Choose one of your published services.");
  const day = (value: string | undefined) => (value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : undefined);
  const { destination: d } = brief;
  if (d.kind === "website" && !/^https:\/\/[^\s/]+\.[^\s]+$/.test(d.url.trim())) throw userError("Give the full https:// address people should land on.");
  let destination = { kind: d.kind, url: line(d.url, 500), label: line(d.label, 80) || "Your page" };
  if (d.kind === "booking_page") {
    const own = await briefFor(ctx, { serviceKey: brief.serviceKey });
    if (own.destination.kind !== "booking_page") throw userError("You have no published Selestial page for this work yet. Publish one, or use your website.");
    destination = own.destination as typeof destination;
  }
  const offer = { text: line(brief.offer.text, 120), terms: line(brief.offer.terms, 240), ...(day(brief.offer.endsOn) ? { endsOn: day(brief.offer.endsOn) } : {}) };
  const setup = await setupOf(ctx, ctx.companyId);
  const dollars = /\$\s?(\d[\d,]*(?:\.\d+)?)\s+off/i.exec(offer.text)?.[1];
  if (dollars && setup?.maxDollarOffCents !== undefined && Number(dollars.replace(/,/g, "")) * 100 > setup.maxDollarOffCents) throw userError(`That is more than the largest discount in Marketing's Playbook, $${setup.maxDollarOffCents / 100}.`);
  const percent = /(\d+(?:\.\d+)?)\s?%\s+off/i.exec(offer.text)?.[1];
  if (percent && setup?.maxPercentOff !== undefined && Number(percent) > setup.maxPercentOff) throw userError(`That is more than the largest discount in Marketing's Playbook, ${setup.maxPercentOff}%.`);
  return { goal: brief.goal, serviceKind: brief.serviceKind, serviceKey: brief.serviceKey, place: line(brief.place, 80), audience: line(brief.audience, 240), offer, ...(day(brief.startOn) ? { startOn: day(brief.startOn) } : {}), ...(day(brief.endOn) ? { endOn: day(brief.endOn) } : {}), tone: line(brief.tone, 200), message: line(brief.message, 90), destination };
}

export const setState = managerMutation({
  windDown: true,
  args: { setId: v.id("marketingCreativeSets"), state: v.union(v.literal("open"), v.literal("archived")) },
  handler: async (ctx, args) => {
    const set = await ownedSet(ctx, args.setId);
    await ctx.db.patch(set._id, { state: args.state, revision: set.revision + 1, updatedAt: Date.now() });
    return null;
  },
});

// ── One set, for its screens ─────────────────────────────────────────────────────────────────────

export const get = companyQuery({
  args: { setId: v.id("marketingCreativeSets") },
  handler: async (ctx, args) => {
    const set = await ctx.db.get(args.setId);
    if (!set || set.companyId !== ctx.companyId) return null;
    const company = ctx.company;
    const evidence = await evidenceOf(ctx, ctx.companyId);
    const [facts, brand, quotes, services] = await Promise.all([factsOf(ctx, company, set.brief, evidence), brandOf(ctx, company), quotesOf(ctx, ctx.companyId), serviceRows(ctx, ctx.companyId)]);
    const files: Record<string, { id: string; url: string | null; kind: string; label: string; generated: boolean; real: boolean }> = {};
    const items = [];
    const counted = [];
    for (const item of await itemsOf(ctx, set)) {
      const s = await standingOf(ctx, { company, set, item, facts });
      counted.push({ item, content: s.content ?? draftContent({ style: item.style, treatment: item.treatment, brief: set.brief, facts, used: [] }), sizes: s.sizes, missing: s.missing });
      for (const [id, { asset, chain }] of s.used) files[id] ??= { id, url: await fileUrl(ctx, asset.storageId), kind: asset.kind, label: asset.label, generated: chain.generated, real: chain.real };
      const job = item.pictureJobId ? await ctx.db.get(item.pictureJobId) : null;
      const picture = job && job.companyId === ctx.companyId ? { jobId: job._id, state: job.state, problem: job.error ?? null, assetId: job.outputs[0] ?? null, url: job.outputs[0] ? await urlOf(ctx, job.outputs[0]) : null } : null;
      const history = item.revisionId ? (await ctx.db.query("marketingCreativeRevisions").withIndex("by_item_number", (q) => q.eq("companyId", ctx.companyId).eq("itemId", item._id)).order("desc").take(10)).map((r) => ({ number: r.number, note: r.note, hook: r.content.hook, at: r.createdAt })) : [];
      items.push({
        id: item._id,
        style: item.style,
        treatment: item.treatment,
        styleName: STYLE_SPECS[item.style].name,
        treatmentName: s.spec.label,
        output: s.content?.finished ? (s.spec.output === "video" ? ("video" as const) : ("image" as const)) : s.spec.output,
        locked: item.locked,
        revisionId: s.revision?._id ?? null,
        number: s.revision?.number ?? null,
        origin: s.revision?.origin ?? null,
        content: s.content,
        quote: s.quote,
        missing: s.missing,
        next: s.missing === "none" ? null : (availability(s.missing, evidence).next ?? NEXT[s.missing]),
        problems: s.problems.map((p) => p.words),
        disclosure: disclosureOf(item, s),
        mixed: s.generated && s.real,
        stage: s.stage,
        standing: s.standing,
        standingWords: s.standingWords,
        approved: s.approved,
        approvedAt: s.approved ? item.approval!.at : null,
        files: await Promise.all(s.files.map(async ({ size, render }) => ({ size, label: SIZE_SPECS[size].label, width: SIZE_SPECS[size].width, height: SIZE_SPECS[size].height, launch: launchable(s.spec.output, size), renderId: render?._id ?? null, state: render?.state ?? ("none" as const), problem: render?.problem ?? null, note: render?.note ?? null, seconds: render?.seconds ?? null, sound: render?.sound ?? null, startedAt: render?.startedAt ?? null, stale: render?.state === "rendering" && Date.now() - render.updatedAt > RENDER_LEASE_MS, urls: render?.state === "ready" ? await Promise.all(render.assetIds.map((id) => urlOf(ctx, id))) : [], poster: render?.posterId ? await urlOf(ctx, render.posterId) : null }))),
        picture,
        history,
      });
    }
    const run = set.runId ? await ctx.db.get(set.runId) : null;
    const words = pricing("campaign_generation", 1);
    const launch = set.launchId ? await ctx.db.get(set.launchId) : null;
    const counts = countRows(counted);
    return {
      id: set._id,
      name: set.name,
      state: set.state,
      revision: set.revision,
      brief: set.brief,
      asks: briefAsks(set.brief, company),
      sizes: set.sizes,
      items,
      files,
      counts,
      ready: items.filter((i) => i.approved).length,
      brand,
      services: services.map((s) => ({ key: s.key, name: s.name })),
      claims: facts.claims.map((c) => c.text),
      quotes: quotes.map(quoteOf),
      launch: launch && launch.companyId === ctx.companyId ? { id: launch._id, name: launch.name } : null,
      /** Files are made in this browser from the company's own material: nothing is bought. New words and AI pictures are, and say so. */
      cost: { files: 0, words: words.ok ? words.credits : null },
      writer: { ready: drafterConfigured(), run: run && run.companyId === ctx.companyId ? { id: run._id, state: run.state, error: run.error ?? null, result: run.result ?? null } : null },
      can: { edit: isManager(ctx.role) && workspaceState(company).ok && set.state === "open" },
    };
  },
});
const NEXT: Record<string, string> = { photo: "Choose a photo.", pair: "Choose the before and the after, and say they are the same room.", clip: "Put in your clip.", presenter: "Bring in the presenter clip.", quote: "Choose the review.", team: "Choose their photo." };
async function urlOf(ctx: QueryCtx, id: Id<"mediaAssets">): Promise<string | null> {
  const asset = await ctx.db.get(id);
  return asset && asset.archivedAt === undefined ? fileUrl(ctx, asset.storageId) : null;
}

// ── Making the files ─────────────────────────────────────────────────────────────────────────────

const token = () => crypto.randomUUID();

/**
 * One output, asked for once. The answer is the same row however often it is asked: already made, being made elsewhere, or
 * this browser's to make. Everything the ad rests on is checked again now. It costs no credits.
 */
export const startRender = managerMutation({
  fullPlan: true,
  args: { setId: v.id("marketingCreativeSets"), itemId: v.id("marketingCreativeItems"), revisionId: v.id("marketingCreativeRevisions"), size: literals(SIZES), /** Start again what another tab, or this one before a refresh, was making. */ takeOver: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    requireWorkspace(ctx.company);
    const set = await ownedSet(ctx, args.setId);
    const { item, s } = await readyToMake(ctx, set, args.itemId, args.revisionId);
    if (!s.sizes.includes(args.size)) throw userError("That size isn't one this ad comes in.");
    const now = Date.now();
    const key = `${args.revisionId}:${args.size}`;
    const row = await ctx.db.query("marketingCreativeRenders").withIndex("by_company_key", (q) => q.eq("companyId", ctx.companyId).eq("key", key)).first();
    if (row?.state === "ready") return { renderId: row._id, state: "ready" as const, token: null };
    if (row?.state === "rendering" && !args.takeOver && now - row.updatedAt < RENDER_LEASE_MS) return { renderId: row._id, state: "busy" as const, token: null };
    const mine = token();
    // A whole ad someone uploaded is its own file: nothing is drawn, and nothing is copied.
    if (s.content!.finished) {
      const asset = s.used.get(s.content!.finished.assetId)!.asset;
      const fields = { state: "ready" as const, token: mine, assetIds: [asset._id], ...(s.content!.finished.seconds ? { seconds: s.content!.finished.seconds } : {}), problem: undefined, updatedAt: now };
      if (row) await ctx.db.patch(row._id, { ...fields, attempts: row.attempts + 1 });
      return { renderId: row?._id ?? (await ctx.db.insert("marketingCreativeRenders", { companyId: ctx.companyId, setId: set._id, itemId: item._id, revisionId: args.revisionId, size: args.size, key, ...fields, attempts: 1, by: ctx.member._id, startedAt: now })), state: "ready" as const, token: null };
    }
    if (row) {
      await ctx.db.patch(row._id, { state: "rendering", token: mine, attempts: row.attempts + 1, problem: undefined, by: ctx.member._id, startedAt: now, updatedAt: now });
      return { renderId: row._id, state: "yours" as const, token: mine };
    }
    return { renderId: await ctx.db.insert("marketingCreativeRenders", { companyId: ctx.companyId, setId: set._id, itemId: item._id, revisionId: args.revisionId, size: args.size, key, state: "rendering", token: mine, attempts: 1, assetIds: [], by: ctx.member._id, startedAt: now, updatedAt: now }), state: "yours" as const, token: mine };
  },
});

async function readyToMake(ctx: Acting, set: CreativeSet, itemId: Id<"marketingCreativeItems">, revisionId: Id<"marketingCreativeRevisions">): Promise<{ item: Item; s: Standing }> {
  if (set.state !== "open") throw userError("This set was put away. Restore it to change it.");
  const item = await ctx.db.get(itemId);
  if (!item || item.companyId !== ctx.companyId || item.setId !== set._id || item.removedAt !== undefined) throw userError("That ad isn't in this set any more.", "not_found");
  const s = await standingOf(ctx, { company: ctx.company, set, item, facts: await factsOf(ctx, ctx.company, set.brief) });
  if (!s.revision || s.revision._id !== revisionId) throw userError("This ad changed since you opened it. Look at the latest, then make it.", "conflict");
  if (s.missing !== "none") throw userError(NEXT[s.missing]);
  if (s.problems.length) throw userError(s.problems[0].words);
  return { item, s };
}

const uploaded = v.object({ storageId: v.id("_storage"), width: v.number(), height: v.number() });
/**
 * The browser made it. The files become Creative Studio assets that name everything they were made from. The same answer
 * twice changes nothing; one from an attempt that was stopped, replaced or already answered is thrown away.
 */
export const finishRender = managerMutation({
  fullPlan: true,
  args: { renderId: v.id("marketingCreativeRenders"), token: v.string(), files: v.array(uploaded), poster: v.optional(uploaded), seconds: v.optional(v.number()), sound: v.optional(v.boolean()), note: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.renderId);
    if (!row || row.companyId !== ctx.companyId) throw userError("Not found.", "not_found");
    const all = [...args.files, ...(args.poster ? [args.poster] : [])];
    if (row.state !== "rendering" || row.token !== args.token) {
      for (const f of all) if (await freshUpload(ctx, f.storageId)) await ctx.storage.delete(f.storageId);
      return { kept: row.state === "ready" && row.token === args.token };
    }
    const item = (await ctx.db.get(row.itemId))!;
    const set = (await ctx.db.get(row.setId))!;
    const revision = (await revisionOf(ctx, item, row.revisionId))!;
    const { content } = revision;
    const output = treatmentOf(revision.style, revision.treatment).output;
    const fail = async (why: string) => {
      for (const f of all) if (await freshUpload(ctx, f.storageId)) await ctx.storage.delete(f.storageId);
      await ctx.db.patch(row._id, { state: "failed", problem: why, updatedAt: Date.now() });
      return { kept: false };
    };
    const { width, height } = SIZE_SPECS[row.size];
    if (args.files.length !== (output === "carousel" ? content.cards.length : 1) || all.some((f) => f.width !== width || f.height !== height)) return fail("The file wasn't the size or number asked for. Try again.");
    const metas = [];
    for (const [i, f] of all.entries()) {
      const meta = await freshUpload(ctx, f.storageId);
      const type = (meta?.contentType ?? "").toLowerCase();
      const video = output === "video" && i < args.files.length;
      if (!meta || !(video ? ["video/mp4", "video/webm"] : ["image/png", "image/jpeg"]).includes(type)) return fail("The file didn't arrive whole. Try again.");
      metas.push({ ...f, type, size: meta.size });
    }
    // Rights are read again: something may have been withdrawn while it was being drawn.
    const s = await standingOf(ctx, { company: ctx.company, set, item: { ...item, style: revision.style, treatment: revision.treatment, revisionId: revision._id }, facts: await factsOf(ctx, ctx.company, set.brief) });
    if (s.problems.length || s.missing !== "none") return fail(s.problems[0]?.words ?? NEXT[s.missing]);
    const sources = [...s.used.values()].map((u) => u.asset._id);
    const now = Date.now();
    const base = `${set.name} · ${STYLE_SPECS[revision.style].name} v${revision.number} · ${SIZE_SPECS[row.size].label}`;
    const ids: Id<"mediaAssets">[] = [];
    for (const [i, m] of metas.entries()) {
      const poster = i >= args.files.length;
      await requireAdmitted(ctx, { storageId: m.storageId, policy: "marketing_media", source: "creative.media", companyId: ctx.companyId, fromLink: false });
      ids.push(await ctx.db.insert("mediaAssets", { companyId: ctx.companyId, kind: m.type.startsWith("video/") ? "video" : "image", origin: "composed", storageId: m.storageId, contentType: m.type, size: m.size, label: `${base}${poster ? " · cover" : output === "carousel" ? ` · card ${i + 1}` : ""}`.slice(0, 120), ...(sources.length ? { sources } : {}), layout: JSON.stringify({ set: set._id, version: revision.number, size: row.size, words: { hook: content.hook, line: content.line, cta: content.cta }, disclosure: disclosureOf(revision, s) }).slice(0, 4000), creative: { setId: set._id, itemId: item._id, revisionId: revision._id, size: row.size, ...(output === "carousel" ? { card: i + 1 } : {}) }, createdBy: ctx.member._id, createdAt: now }));
    }
    const posterId = args.poster ? ids.pop() : undefined;
    await ctx.db.patch(row._id, { state: "ready", assetIds: ids, ...(posterId ? { posterId } : {}), ...(args.seconds ? { seconds: args.seconds } : {}), ...(args.sound !== undefined ? { sound: args.sound } : {}), ...(args.note ? { note: args.note.slice(0, 300) } : {}), problem: undefined, updatedAt: now });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "marketing.creative_file_made", actor: byMember(ctx), subject: { table: "marketingCreativeSets", id: set._id }, data: { size: row.size, style: revision.style, files: ids.length } });
    return { kept: true };
  },
});

/** The browser couldn't make it, a person stopped it, or it is still working. The files already made stay as they are. */
export const reportRender = managerMutation({
  fullPlan: true,
  args: { renderId: v.id("marketingCreativeRenders"), token: v.string(), state: v.union(v.literal("failed"), v.literal("cancelled"), v.literal("working")), problem: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.renderId);
    if (!row || row.companyId !== ctx.companyId) throw userError("Not found.", "not_found");
    if (row.state !== "rendering" || row.token !== args.token) return { going: false };
    if (args.state !== "working") await ctx.db.patch(row._id, { state: args.state, problem: (args.problem ?? (args.state === "cancelled" ? "Stopped. Nothing was charged." : "It couldn't be made.")).slice(0, 300), updatedAt: Date.now() });
    else await ctx.db.patch(row._id, { updatedAt: Date.now() });
    return { going: args.state === "working" };
  },
});

/** An AI illustration for one picture ad, through the same allowance, hold and worker as every generation. One press is one job. */
export const makePicture = managerMutation({
  fullPlan: true,
  args: { setId: v.id("marketingCreativeSets"), itemId: v.id("marketingCreativeItems"), prompt: v.string(), press: v.string() },
  handler: async (ctx, args) => {
    requireWorkspace(ctx.company);
    const set = await ownedSet(ctx, args.setId);
    const item = await ctx.db.get(args.itemId);
    if (!item || item.companyId !== ctx.companyId || item.setId !== set._id || item.removedAt !== undefined) throw userError("That ad isn't in this set any more.", "not_found");
    if (item.style !== "static") throw userError("Only a static ad may sit on an illustration. The others show real work, or none.");
    if (!/^[\w-]{8,64}$/.test(args.press)) throw userError("Try that again.");
    const jobId = await queueGeneration(ctx, { company: ctx.company, member: ctx.member, kind: "image_generate", prompt: `${text(args.prompt, "What to draw", 800)}\nAn illustration for an advertisement. No words, letters, logos, people's faces or before-and-after results.`, sources: [], params: { size: "1024x1536", n: 1 }, requestKey: `creative:${item._id}:${args.press}` });
    await ctx.db.patch(item._id, { pictureJobId: jobId, updatedAt: Date.now() });
    return { jobId };
  },
});

/** New words from Marketing's writer for the ads nobody locked. Charged once, only if it writes something usable. */
export const rewrite = managerMutation({
  fullPlan: true,
  args: { setId: v.id("marketingCreativeSets"), itemIds: v.optional(v.array(v.id("marketingCreativeItems"))), request: v.optional(v.string()) },
  handler: async (ctx, args) => {
    requireWorkspace(ctx.company);
    const set = await ownedSet(ctx, args.setId);
    if (set.state !== "open") throw userError("This set was put away. Restore it to change it.");
    const items = (await itemsOf(ctx, set)).filter((i) => !i.locked && i.revisionId && (!args.itemIds || args.itemIds.includes(i._id)));
    if (!items.length) throw userError(args.itemIds?.length ? "Its words are locked. Unlock them first." : "Every ad's words are locked. Unlock one first.");
    return startCreativeWords(ctx, { company: ctx.company, member: ctx.member, actor: byMember(ctx), set, itemIds: items.map((i) => i._id), request: args.request });
  },
});

// ── Deciding ─────────────────────────────────────────────────────────────────────────────────────

/** Yes to exactly these versions and their files, for ads. It launches nothing and spends nothing. */
export const approve = managerMutation({
  fullPlan: true,
  args: { setId: v.id("marketingCreativeSets"), ads: v.array(v.object({ itemId: v.id("marketingCreativeItems"), revisionId: v.id("marketingCreativeRevisions") })) },
  handler: async (ctx, args) => {
    requireWorkspace(ctx.company);
    const set = await ownedSet(ctx, args.setId);
    if (!args.ads.length || args.ads.length > MOST_ADS) throw userError("Choose the ads to approve.");
    const asks = briefAsks(set.brief, ctx.company);
    if (asks.length) throw userError(asks[0].words);
    for (const ad of args.ads) {
      const { item, s } = await readyToMake(ctx, set, ad.itemId, ad.revisionId);
      if (!s.allMade) throw userError("Make every size of it first, or take a size out of the set.");
      for (const id of s.assetIds) await ctx.db.patch(id, { adApproval: { state: "approved", by: ctx.member._id, at: Date.now(), note: "Approved in its creative set." } });
      await ctx.db.patch(item._id, { approval: { revisionId: ad.revisionId, key: await approvalKey(set, ad.revisionId, s.assetIds), by: ctx.member._id, at: Date.now() }, updatedAt: Date.now() });
    }
    await recordEvent(ctx, { companyId: ctx.companyId, type: "marketing.creative_approved", actor: byMember(ctx), subject: { table: "marketingCreativeSets", id: set._id }, data: { ads: args.ads.length } });
    return null;
  },
});

/** Takes the yes back. Nothing already prepared from it can be turned on until another ad is picked. */
export const withdraw = managerMutation({
  windDown: true,
  args: { setId: v.id("marketingCreativeSets"), itemId: v.id("marketingCreativeItems") },
  handler: async (ctx, args) => {
    const set = await ownedSet(ctx, args.setId);
    const item = await ctx.db.get(args.itemId);
    if (!item || item.companyId !== ctx.companyId || item.setId !== set._id) throw userError("Not found.", "not_found");
    if (!item.approval) return null;
    const made = await ctx.db.query("marketingCreativeRenders").withIndex("by_item", (q) => q.eq("companyId", ctx.companyId).eq("itemId", item._id).eq("revisionId", item.approval!.revisionId)).take(20);
    await unapprove(ctx, item, made.flatMap((r) => r.assetIds));
    await recordEvent(ctx, { companyId: ctx.companyId, type: "marketing.creative_withdrawn", actor: byMember(ctx), subject: { table: "marketingCreativeSets", id: set._id } });
    return null;
  },
});

// ── Presets and reviews ──────────────────────────────────────────────────────────────────────────

export const savePreset = managerMutation({
  fullPlan: true,
  args: { setId: v.id("marketingCreativeSets"), name: v.string() },
  handler: async (ctx, args) => {
    requireWorkspace(ctx.company);
    const set = await ownedSet(ctx, args.setId);
    const items = await itemsOf(ctx, set);
    if (!items.length) throw userError("Choose at least one ad first.");
    const mine = (await ctx.db.query("marketingCreativePresets").withIndex("by_company_created", (q) => q.eq("companyId", ctx.companyId)).take(100)).filter((p) => p.archivedAt === undefined);
    if (mine.length >= 30) throw userError("You have 30 saved mixes. Remove one first.", "limit");
    return ctx.db.insert("marketingCreativePresets", { companyId: ctx.companyId, name: text(args.name, "The name", 60), mix: items.map((i) => ({ style: i.style, treatment: i.treatment })), sizes: set.sizes, createdBy: ctx.member._id, createdAt: Date.now() });
  },
});
export const removePreset = managerMutation({
  windDown: true,
  args: { presetId: v.id("marketingCreativePresets") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.presetId);
    if (!row || row.companyId !== ctx.companyId) throw userError("Not found.", "not_found");
    await ctx.db.patch(row._id, { archivedAt: Date.now() });
    return null;
  },
});

/** A real review, word for word, with where it is from and how the person said yes. */
export const saveQuote = managerMutation({
  fullPlan: true,
  args: { text: v.string(), author: v.string(), source: v.string(), sourceUrl: v.optional(v.string()), rating: v.optional(v.number()), permission: v.string() },
  handler: async (ctx, args) => {
    requireWorkspace(ctx.company);
    const words = text(args.text, "Their words", 280).replace(/^["“]|["”]$/g, "");
    if (words.length < 12) throw userError("Copy the review as they wrote it.");
    if (args.rating !== undefined && (args.rating < 1 || args.rating > 5 || Math.round(args.rating * 10) !== args.rating * 10)) throw userError("A rating is between 1 and 5, as they gave it.");
    const url = args.sourceUrl?.trim();
    if (url && !/^https:\/\/[^\s/]+\.[^\s]+$/.test(url)) throw userError("The link must be a full https:// address.");
    if ((await quotesOf(ctx, ctx.companyId)).length >= 60) throw userError("You have 60 saved reviews. Remove one first.", "limit");
    return ctx.db.insert("marketingQuotes", { companyId: ctx.companyId, text: words, author: text(args.author, "Who said it", 60), source: text(args.source, "Where it is from", 60), ...(url ? { sourceUrl: url } : {}), ...(args.rating !== undefined ? { rating: args.rating } : {}), permission: { note: text(args.permission, "How they agreed", 300), by: ctx.member._id, at: Date.now() }, createdAt: Date.now() });
  },
});
/** They changed their mind, or it shouldn't be used. Every ad with it stops being usable at once. */
export const revokeQuote = managerMutation({
  windDown: true,
  args: { quoteId: v.id("marketingQuotes") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.quoteId);
    if (!row || row.companyId !== ctx.companyId) throw userError("Not found.", "not_found");
    await ctx.db.patch(row._id, { revokedAt: Date.now() });
    return null;
  },
});

// ── Taking it away ───────────────────────────────────────────────────────────────────────────────

const slug = (value: string) => value.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "ads";

/**
 * Everything a download holds: only approved ads whose files are ready and may be used now. What is left out is named with
 * the reason. Production notes are kept apart from the ads themselves. Nothing here says an ad was published.
 */
export const exportSet = companyQuery({
  args: { setId: v.id("marketingCreativeSets"), itemId: v.optional(v.id("marketingCreativeItems")) },
  handler: async (ctx, args) => {
    const set = await ctx.db.get(args.setId);
    if (!set || set.companyId !== ctx.companyId) return null;
    if (!isManager(ctx.role)) throw userError("Only an Owner or Manager downloads ads.", "not_allowed");
    const company = ctx.company;
    const facts = await factsOf(ctx, company, set.brief);
    const ads = [];
    const files: { name: string; url: string }[] = [];
    const texts: { name: string; content: string }[] = [];
    const left: { ad: string; why: string }[] = [];
    for (const [index, item] of (await itemsOf(ctx, set)).entries()) {
      if (args.itemId && item._id !== args.itemId) continue;
      const s = await standingOf(ctx, { company, set, item, facts });
      const label = `${index + 1}. ${STYLE_SPECS[item.style].name}`;
      const stem = `${String(index + 1).padStart(2, "0")}-${slug(STYLE_SPECS[item.style].name)}_v${s.revision?.number ?? 0}`;
      if (s.content && !s.content.finished) texts.push({ name: `production-notes/${stem}.txt`, content: productionNotes(label, s) });
      if (!s.approved || !s.content) {
        left.push({ ad: label, why: s.problems[0]?.words ?? (s.missing !== "none" ? NEXT[s.missing] : !s.allMade ? "Not every size was made." : "It isn't approved yet.") });
        continue;
      }
      const c = s.content;
      const names: { name: string; size: Size; width: number; height: number; card?: number }[] = [];
      let whole = true;
      for (const f of s.files) {
        for (const [i, id] of f.render!.assetIds.entries()) {
          const asset = await ctx.db.get(id);
          const url = asset ? await fileUrl(ctx, asset.storageId) : null;
          if (!asset || !url) {
            whole = false;
            continue;
          }
          const ext = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "video/mp4": "mp4", "video/webm": "webm", "video/quicktime": "mov" }[asset.contentType] ?? "bin";
          const name = `ads/${stem}_${f.size}${s.spec.output === "carousel" ? `_card-${i + 1}` : ""}.${ext}`;
          files.push({ name, url });
          names.push({ name, size: f.size, width: c.finished?.width ?? SIZE_SPECS[f.size].width, height: c.finished?.height ?? SIZE_SPECS[f.size].height, ...(s.spec.output === "carousel" ? { card: i + 1 } : {}) });
        }
        const poster = f.render!.posterId ? await urlOf(ctx, f.render!.posterId) : null;
        if (poster) files.push({ name: `ads/${stem}_${f.size}_cover.png`, url: poster });
      }
      if (!whole) {
        left.push({ ad: label, why: "One of its files is still being checked. Try again in a minute." });
        continue;
      }
      const captions = s.spec.output === "video" && !c.finished ? captionsOf(c.scenes) : "";
      if (captions) texts.push({ name: `ads/${stem}.srt`, content: captions });
      const disclosure = disclosureOf(item, s);
      texts.push({ name: `ads/${stem}_copy.txt`, content: [`PRIMARY TEXT\n${c.primaryText}`, `HEADLINE\n${c.headline}`, `DESCRIPTION\n${c.description}`, `BUTTON\n${META_CTA_WORDS[c.cta]}`, `LINK\n${set.brief.destination.url || set.brief.destination.label}`, ...(s.spec.output === "carousel" ? [`CARDS, IN ORDER\n${c.cards.map((x, i) => `${i + 1}. ${x.title}${x.body ? `: ${x.body}` : ""}`).join("\n")}`] : [])].join("\n\n") });
      ads.push({ ad: label, style: item.style, version: s.revision!.number, revisionId: s.revision!._id, approvedAt: new Date(item.approval!.at).toISOString(), files: names, ...(captions ? { captions: `ads/${stem}.srt` } : {}), copy: { primaryText: c.primaryText, headline: c.headline, description: c.description, button: META_CTA_WORDS[c.cta] }, usage: [disclosure ? `Contains AI-made material. Shown on the ad as "${disclosure}".` : null, s.real ? "Shows real work, with permission recorded." : null, s.quote ? `A review by ${s.quote.author}, from ${s.quote.source}, reused with permission.` : null].filter((x): x is string => x !== null), directLaunch: s.direct.length > 0 });
    }
    const manifest = { schema: "selestial.marketing.creative-set/1", note: "Prepared by Selestial for you to use. Nothing in this file was published, and no ad account was changed.", company: company.name, set: { name: set.name, version: set.revision }, offer: set.brief.offer.text ? set.brief.offer : null, destination: set.brief.destination, ads, notIncluded: left };
    return { name: `${slug(company.name)}-${slug(set.name)}-v${set.revision}`, ads: ads.length, left, files, texts: [...texts, { name: "manifest.json", content: JSON.stringify(manifest, null, 2) }] };
  },
});

function productionNotes(label: string, s: Standing): string {
  const c = s.content!;
  return [
    `${label} (${s.spec.label}), version ${s.revision!.number}`,
    "Notes for making this ad. Not part of the ad.",
    `\nPICTURE\n${c.visual}`,
    ...(c.scenes.length ? [`\nSHOTS\n${c.scenes.map((x, i) => `${i + 1}. ${x.seconds.toFixed(1)} s${x.say ? ` | Say: ${x.say}` : ""}${x.show ? ` | On screen: ${x.show}` : ""}${x.film ? ` | Film: ${x.film}` : ""}`).join("\n")}`] : []),
    `\nWHAT IT RESTS ON\n${c.sources.map((x) => `- ${x.what}`).join("\n")}`,
  ].join("\n");
}

// ── Launch ads, and what came of it ──────────────────────────────────────────────────────────────

/** For the picker in Launch ads: the set on this launch, how each ad in it stands, and the others there are. */
export const forLaunch = companyQuery({
  args: { launchId: v.id("marketingLaunches") },
  handler: async (ctx, args) => {
    const launch = await ctx.db.get(args.launchId);
    if (!launch || launch.companyId !== ctx.companyId) return null;
    const chosen = launch.brief.creative ?? null;
    const set = chosen ? await ctx.db.get(chosen.setId) : null;
    const mine = set && set.companyId === ctx.companyId ? set : null;
    const others = [];
    for (const row of await ctx.db.query("marketingCreativeSets").withIndex("by_company_updated", (q) => q.eq("companyId", ctx.companyId).eq("state", "open")).order("desc").take(12)) {
      const items = await itemsOf(ctx, row);
      if (items.length) others.push({ id: row._id, name: row.name, ads: items.length, fromHere: row.launchId === launch._id });
    }
    const rows = mine ? await launchRows(ctx, ctx.company, mine) : [];
    const pick = chosen?.pick ?? null;
    return {
      set: mine ? { id: mine._id, name: mine.name, rows, ready: rows.filter((r) => r.standing === "ready").length, download: rows.filter((r) => r.standing === "ready" || r.standing === "export_only").length } : null,
      pick: pick ? { itemId: pick.itemId, number: pick.number, size: pick.size, newer: rows.some((r) => r.itemId === pick.itemId && r.number !== null && r.number > pick.number) } : null,
      others,
      path: mine ? setPath(mine._id) : null,
    };
  },
});

/**
 * What each ad led to. A campaign runs one ad, so its figures belong to that ad's exact version and to no other in the
 * set. An ad that never ran has no figures: unknown stays unknown, and nothing is ranked.
 */
export const results = companyQuery({
  args: { setId: v.id("marketingCreativeSets") },
  handler: async (ctx, args) => {
    const set = await ctx.db.get(args.setId);
    if (!set || set.companyId !== ctx.companyId) return null;
    const uses = (await ctx.db.query("marketingCreativeUses").withIndex("by_set", (q) => q.eq("companyId", ctx.companyId).eq("setId", set._id)).order("desc").take(40)).filter((u) => u.replacedAt === undefined);
    const rows = [];
    for (const use of uses) {
      const [launch, campaign, revision, item] = await Promise.all([ctx.db.get(use.launchId), ctx.db.get(use.campaignId), ctx.db.get(use.revisionId), ctx.db.get(use.itemId)]);
      if (!launch || !campaign || !revision || !item) continue;
      const channel = (await channelsOf(ctx, launch)).find((c) => c.campaign._id === campaign._id);
      const made = campaign.execution?.meta ?? null;
      const ran = campaign.execution?.everRan ?? false;
      const out = channel && ran ? (await resultsOf(ctx, launch, [channel], isManager(ctx.role))).channels[0] : null;
      const commercial = launch.brief.serviceKind === "commercial" || launch.brief.serviceKind === "office";
      const booked = out ? (commercial ? out.walkthroughs : out.booked) : null;
      const spend = out?.reported.spendCents ?? null;
      rows.push({ itemId: item._id, revisionId: revision._id, version: revision.number, hook: revision.content.hook, launch: { id: launch._id, name: launch.name }, platform: { campaignId: made?.campaignId ?? null, adSetId: made?.adSetId ?? null, adId: made?.adId ?? null, creativeId: made?.creativeId ?? null }, ran, spendCents: spend, qualified: out?.qualified ?? null, booked, bookedWords: commercial ? "Booked walkthroughs" : "Booked cleans", costPerBookedCents: spend !== null && booked ? Math.round(spend / booked) : null });
    }
    return { rows };
  },
});

