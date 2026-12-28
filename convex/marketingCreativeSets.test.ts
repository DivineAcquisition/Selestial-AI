/**
 * Ad creative sets (docs/marketing/11-ad-creative-sets.md) over the product's own functions. Meta and the credit ledger are the
 * repository's stand-ins; the browser's drawing is stood in for by tests/adSetsHarness.ts and is tested for real in
 * tests/journey/creative-sets.journey.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { approveAds, asset, edit, makeAll, ops, put, render, see, start } from "../tests/adSetsHarness";
import { addMember, company, finishFileChecks, start as begin } from "../tests/harness";
import { approve, authorize, connectMeta, draft, editBy, LAUNCH_ENV, maple, view, work, type Maple } from "../tests/launchHarness";
import { billing } from "../tests/setupBilling";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { countsOf, planSegments, presenterBrief } from "./lib/marketing/creative/catalog";
import { mockMarketingDrafter } from "./lib/marketing/drafter";

const NOON = Date.UTC(2026, 11, 28, 17);
let s: Maple;
beforeEach(async () => {
  vi.useFakeTimers();
  vi.setSystemTime(NOON);
  for (const [name, value] of Object.entries(LAUNCH_ENV)) vi.stubEnv(name, value);
  s = await maple(begin(), { photo: false });
  const rest = globalThis.fetch;
  vi.stubGlobal("fetch", ((input: RequestInfo | URL, init?: RequestInit) => (/^https:\/\/(oauth2\.googleapis|googleads\.googleapis|graph\.facebook)\.com\//.test(String(input instanceof Request ? input.url : input)) ? s.ads.fetch(input, init) : rest(input, init))) as typeof fetch);
});
afterEach(() => {
  mockMarketingDrafter.concepts = null;
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});
const co = () => ({ companyId: s.companyId });
const FOUR = [{ style: "static", treatment: "type_only" }, { style: "static", treatment: "picture" }, { style: "ugc_video", treatment: "record_script" }, { style: "animation", treatment: "checklist" }] as const;
const words = (e: Promise<unknown>) => e.then(() => "nothing was refused", (x: { data?: string | { message: string }; message: string }) => (typeof x.data === "string" ? (JSON.parse(x.data) as { message: string }).message : (x.data?.message ?? x.message)));

describe("choosing and changing", () => {
  it("counts four ads and eight files, survives a refresh, and an edited opening leaves the others alone", async () => {
    const setId = await start(s, [...FOUR]);
    const before = await see(s, setId);
    expect(before.items).toHaveLength(4);
    expect(before.counts).toMatchObject({ ads: 4, files: 8 });
    expect(before.counts.words).toBe("4 ads · 8 files · 1 video needs footage · 1 picture needs a photo");
    // Four openings, each its own.
    expect(new Set(before.items.map((i) => i.content!.hook)).size).toBe(4);
    await edit(s, setId, before.items[2].id, () => ({ hook: "Too tired to clean on a Friday?" }));
    const after = await see(s, setId);
    expect(after.items[2]).toMatchObject({ number: 2, content: { hook: "Too tired to clean on a Friday?" } });
    for (const i of [0, 1, 3]) expect(after.items[i].revisionId).toBe(before.items[i].revisionId);
    // The version before is still there, word for word.
    await ops(s, setId, [{ op: "restore", itemId: after.items[2].id, number: 1 }]);
    expect((await see(s, setId)).items[2].content!.hook).toBe(before.items[2].content!.hook);
  });

  it("refuses a change made from an older screen", async () => {
    const setId = await start(s, [...FOUR]);
    const { revision, items } = await see(s, setId);
    await ops(s, setId, [{ op: "rename", name: "January ideas" }]);
    expect(await words(s.as.mutation(api.marketingCreativeSets.change, { ...co(), setId, revision, ops: [{ op: "remove", itemId: items[0].id }] }))).toMatch(/changed since you opened them/);
    expect((await see(s, setId)).items).toHaveLength(4);
  });

  it("a before and after is one ad however it is made, and a carousel's cards are files, not ads", () => {
    expect(countsOf([{ output: "carousel", cards: 4, sizes: 2, missing: "none" }, { output: "image", cards: 0, sizes: 2, missing: "pair" }])).toMatchObject({ ads: 2, files: 10 });
  });

  it("keeps a mix as a preset, without its words, offer or approvals", async () => {
    const setId = await start(s, [FOUR[0], FOUR[3]]);
    const seen = await see(s, setId);
    await ops(s, setId, [{ op: "brief", brief: { ...seen.brief, offer: { text: "$20 off the first visit", terms: "New clients.", endsOn: "2026-12-31" } } }]);
    const presetId = await s.as.mutation(api.marketingCreativeSets.savePreset, { ...co(), setId, name: "Quick pair" });
    const { setId: again } = await s.as.mutation(api.marketingCreativeSets.create, { ...co(), mix: [FOUR[0], FOUR[3]], presetId });
    const next = await see(s, again);
    expect(next.brief.offer).toEqual({ text: "", terms: "" });
    expect(next.items.every((i) => i.content === null && !i.approved)).toBe(true);
  });

  it("suggests a starting mix from the company's own service, and only offers a swap for missing proof", async () => {
    const studio = await s.as.query(api.marketingCreativeSets.studio, { ...co() });
    expect(studio.bundles[0].recommended).toBe(true);
    const recurring = studio.bundles.find((b) => b.key === "recurring")!;
    expect(recurring).toMatchObject({ service: "Recurring home cleaning" });
    expect(recurring.missing.length).toBeGreaterThan(0);
    expect(recurring.substitute).toHaveLength(recurring.mix.length);
    expect(studio.styles.find((x) => x.id === "before_after")!.ways[0]).toMatchObject({ ok: false, next: "Add two photos of the same room from one job." });
  });
});

describe("only what is true", () => {
  it("makes a branded picture and a checklist from published facts alone", async () => {
    const setId = await start(s, [FOUR[0], FOUR[3]]);
    const { items } = await see(s, setId);
    expect(items.map((i) => [i.missing, i.problems, i.stage])).toEqual([["none", [], "preview"], ["none", [], "preview"]]);
    expect(items[1].content!.points).toEqual(["Wipe kitchen counters"]);
    await makeAll(s, setId);
    await approveAds(s, setId, items.map((i) => i.id));
    const out = (await s.as.query(api.marketingCreativeSets.exportSet, { ...co(), setId }))!;
    expect(out.ads).toBe(2);
    expect(out.files.map((f) => f.name)).toContain("ads/02-animation_v1_9x16.mp4");
    expect(out.texts.map((t) => t.name)).toEqual(expect.arrayContaining(["ads/02-animation_v1.srt", "production-notes/01-static_v1.txt", "manifest.json"]));
    const text = JSON.stringify(out.texts);
    expect(text).not.toMatch(/Novara|Example|lorem/i);
    expect(text).toMatch(/Nothing in this file was published/);
  });

  it("stops invented prices, offers, urgency, deposits, claims and quotes, and says what to do", async () => {
    const setId = await start(s, [FOUR[0]]);
    const { items, brief } = await see(s, setId);
    const say = async (hook: string) => (await edit(s, setId, items[0].id, () => ({ hook })), (await see(s, setId)).items[0].problems);
    expect((await say("Now $49 for any home"))[0]).toMatch(/isn't your published starting price/);
    expect((await say("Take 20% off this month"))[0]).toMatch(/isn't in this set's offer/);
    expect((await say("Only 3 spots left"))[0]).toMatch(/nothing here shows that/);
    expect((await say("Get your full deposit back"))[0]).toMatch(/landlord/);
    expect((await say("Fully insured cleaners"))[0]).toMatch(/haven't confirmed/);
    expect((await say("“Best cleaners I ever had”"))[0]).toMatch(/customer's words/);
    await say("$20 off your first visit");
    await ops(s, setId, [{ op: "brief", brief: { ...brief, offer: { text: "$20 off your first visit", terms: "New clients.", endsOn: "2026-12-30" } } }]);
    expect((await see(s, setId)).items[0].problems).toEqual([]);
    vi.setSystemTime(NOON + 4 * 86_400_000);
    expect((await see(s, setId)).items[0].problems.join()).toMatch(/offer ended/);
    expect(await words(render(s, setId, items[0].id, "4x5"))).toMatch(/offer ended/);
  });

  it("an AI presenter never speaks as a customer, and keeps its label when real clips are cut in", async () => {
    const setId = await start(s, [{ style: "ugc_video", treatment: "ai_presenter" }], { sizes: ["9x16"] });
    let [item] = (await see(s, setId)).items;
    expect(item).toMatchObject({ missing: "presenter", stage: "script" });
    const clip = await s.as.mutation(api.creative.importGenerated, { ...co(), storageId: await put(s, "video"), label: "Presenter take 1", tool: "Higgsfield", rights: "My plan allows ads" });
    const real = await asset(s, { label: "Sink close-up", kind: "video" });
    await finishFileChecks(s.t);
    const library = await s.as.query(api.creative.library, { ...co(), paginationOpts: { numItems: 10, cursor: null } });
    expect(library.page.find((a) => a.assetId === clip)).toMatchObject({ origin: "generated", realWork: false, imported: { tool: "Higgsfield" } });
    // It can't be recorded as real work.
    expect(await words(s.as.mutation(api.creative.grantMarketingPermission, { ...co(), assetId: clip, note: "ok" }))).toMatch(/original/);
    await edit(s, setId, item.id, (c) => ({ scenes: [...c.scenes.map((x) => (x.kind === "person" ? { ...x, assetId: clip, from: 0, to: 4 } : x)).slice(0, 2), { id: "w", kind: "work" as const, seconds: 3, say: "", show: "", film: "", assetId: real, from: 0, to: 3 }, ...c.scenes.slice(-1)] }));
    [item] = (await see(s, setId)).items;
    expect(item).toMatchObject({ missing: "none", mixed: true, disclosure: "AI presenter", problems: [] });
    await edit(s, setId, item.id, (c) => ({ scenes: c.scenes.map((x, i) => (i === 0 ? { ...x, say: "I booked them for my kitchen." } : x)) }));
    expect((await see(s, setId)).items[0].problems[0]).toMatch(/AI presenter can't speak as a customer/);
    // The made file remembers both.
    await edit(s, setId, item.id, (c) => ({ scenes: c.scenes.map((x, i) => (i === 0 ? { ...x, say: "Need a hand with the cleaning?" } : x)) }));
    await makeAll(s, setId);
    const made = (await s.as.query(api.creative.library, { ...co(), paginationOpts: { numItems: 20, cursor: null } })).page.find((a) => a.fromSet && a.kind === "video")!;
    expect(made).toMatchObject({ provenance: "mixed", realWork: true });
    // Neither the real clip nor anything made from it may go to a generator.
    expect(await words(s.as.mutation(api.creative.generate, { ...co(), kind: "image_edit", prompt: "Brighter", sources: [made.assetId], params: {} }))).toMatch(/video cannot|real job photo/i);
    // An AI clip can't stand in for cleaning.
    await edit(s, setId, item.id, (c) => ({ scenes: c.scenes.map((x) => (x.kind === "work" ? { ...x, assetId: clip } : x)) }));
    expect((await see(s, setId)).items[0].problems.join()).toMatch(/Cleaning clips show only real work/);
  });

  it("plans a longer presenter in lengths a video model takes, and keeps the company out of the brief", () => {
    expect(planSegments(15)).toEqual([10, 6]);
    expect(planSegments(8)).toEqual([8]);
    const text = presenterBrief({ lines: [{ seconds: 15, say: "Need a hand with the cleaning?" }], tone: "" });
    expect(text).toMatch(/Render only the presenter/);
    expect(text).toMatch(/make 2: 10 s, 6 s/);
    expect(text).not.toMatch(/Maple|Baltimore/);
  });
});

describe("before and after", () => {
  const pair = async (before: Id<"mediaAssets">, after: Id<"mediaAssets">, space = "Kitchen") => {
    const setId = await start(s, [{ style: "before_after", treatment: "split" }], { sizes: ["1x1"] });
    const [{ id }] = (await see(s, setId)).items;
    await edit(s, setId, id, () => ({ photoId: before, afterId: after, pair: { space, beforeId: before, afterId: after, by: s.memberId, at: 0 } }));
    return { setId, id, item: (await see(s, setId)).items[0] };
  };
  const jobs = () =>
    s.t.run(async (ctx) => {
      const customerId = await ctx.db.insert("customers", { companyId: s.companyId, name: "Pat Lee", kind: "home", status: "active", createdAt: NOON } as never);
      const propertyId = await ctx.db.insert("properties", { companyId: s.companyId, customerId, label: "Home", address: { line1: "1 Elm St", city: "Baltimore", region: "MD", postalCode: "21201" }, kind: "home", status: "active", createdAt: NOON } as never);
      const job = { companyId: s.companyId, customerId, propertyId, serviceType: "Deep clean", scope: "Whole home", requiredSkills: [], startsAt: NOON, endsAt: NOON + 3_600_000, status: "completed" as const, createdAt: NOON };
      return [await ctx.db.insert("jobs", job), await ctx.db.insert("jobs", job)] as const;
    });

  it("is made from two permitted photos a person says are the same room", async () => {
    const [a, b] = [await asset(s, { label: "Before" }), await asset(s, { label: "After" })];
    const { item, setId, id } = await pair(a, b);
    expect(item).toMatchObject({ missing: "none", problems: [] });
    expect(item.content!.pair).toMatchObject({ space: "Kitchen", by: s.memberId });
    expect(item.content!.pair!.at).toBeGreaterThan(0);
    // Another photo needs saying so again.
    const c = await asset(s, { label: "Another room" });
    await edit(s, setId, id, () => ({ afterId: c, pair: undefined }));
    expect((await see(s, setId)).items[0].missing).toBe("pair");
  });

  it("is refused without permission, from an AI picture, or once permission is withdrawn", async () => {
    const [a, b] = [await asset(s, { label: "Before" }), await asset(s, { label: "After" })];
    const none = await asset(s, { label: "No permission" }, false);
    const made = await asset(s, { label: "Drawn kitchen", origin: "generated" }, false);
    expect((await pair(a, none)).item.problems[0]).toMatch(/without permission/);
    expect((await pair(a, made)).item.problems.join()).toMatch(/made with AI/);
    const { setId, id } = await pair(a, b);
    await makeAll(s, setId);
    await approveAds(s, setId, [id]);
    expect((await see(s, setId)).items[0].standing).toBe("ready");
    await s.as.mutation(api.creative.withdrawMarketingPermission, { ...co(), assetId: b });
    const after = await see(s, setId);
    expect(after.items[0]).toMatchObject({ approved: false, standing: "needs_work" });
    expect((await s.as.query(api.marketingCreativeSets.exportSet, { ...co(), setId }))).toMatchObject({ ads: 0, left: [{ why: expect.stringMatching(/without permission/) }] });
    // The file made from it can't be approved on its own either.
    const file = (await s.as.query(api.creative.library, { ...co(), paginationOpts: { numItems: 20, cursor: null } })).page.find((x) => x.fromSet)!;
    expect(await words(s.as.mutation(api.marketingContent.setAssetAdUse, { ...co(), assetId: file.assetId, state: "approved" }))).toMatch(/has no permission/);
  });

  it("is refused when the photos are from two jobs, or its own record is broken", async () => {
    const both = await jobs();
    const [a, b] = [await asset(s, { label: "Before", jobId: both[0] }), await asset(s, { label: "After", jobId: both[1] })];
    expect((await pair(a, b)).item.problems.join()).toMatch(/two different jobs/);
    // A composition whose source is gone, or that names itself, is stopped and treated as real.
    const gone = await asset(s, { label: "Gone" });
    const lost = await asset(s, { label: "Lost", origin: "composed", sources: [gone] }, false);
    await s.t.run((ctx) => ctx.db.delete(gone));
    const loop = await asset(s, { label: "Loop", origin: "composed" }, false);
    await s.t.run((ctx) => ctx.db.patch(loop, { sources: [loop] }));
    for (const id of [lost, loop]) {
      expect(await words(s.as.mutation(api.marketingContent.setAssetAdUse, { ...co(), assetId: id, state: "approved" }))).toMatch(/gone|can't be followed/);
      expect(await words(s.as.mutation(api.creative.generate, { ...co(), kind: "image_edit", prompt: "Brighter", sources: [id], params: {} }))).toMatch(/real job photo/);
    }
  });
});

describe("making files", () => {
  it("asks once however often it is pressed, retries only what failed, and throws a late answer away", async () => {
    const setId = await start(s, [FOUR[0], FOUR[3]], { sizes: ["1x1"] });
    const { items } = await see(s, setId);
    await render(s, setId, items[0].id, "1x1");
    const lost = await render(s, setId, items[1].id, "1x1", { lose: true });
    expect(lost.state).toBe("yours");
    // A double press finds the same row, being made.
    expect(await render(s, setId, items[1].id, "1x1")).toEqual({ renderId: lost.renderId, state: "busy", token: null });
    await s.as.mutation(api.marketingCreativeSets.reportRender, { ...co(), renderId: lost.renderId, token: lost.token!, state: "failed", problem: "The tab was closed." });
    let seen = await see(s, setId);
    expect(seen.items.map((i) => i.files[0].state)).toEqual(["ready", "failed"]);
    // The finished one can be used while the other waits.
    await approveAds(s, setId, [items[0].id]);
    expect(await render(s, setId, items[1].id, "1x1")).toMatchObject({ state: "yours", renderId: lost.renderId });
    seen = await see(s, setId);
    expect(seen.items.map((i) => i.files[0].state)).toEqual(["ready", "ready"]);
    const late = await put(s, "video");
    expect(await s.as.mutation(api.marketingCreativeSets.finishRender, { ...co(), renderId: lost.renderId, token: lost.token!, files: [{ storageId: late, width: 1080, height: 1080 }] })).toEqual({ kept: false });
    expect(await s.t.run((ctx) => ctx.db.system.get(late))).toBeNull();
    // Asked again, the made one is just found.
    expect(await render(s, setId, items[0].id, "1x1")).toMatchObject({ state: "ready" });
    expect(await s.t.run(async (ctx) => (await ctx.db.query("marketingCreativeRenders").collect()).length)).toBe(2);
    expect(await s.t.run((ctx) => ctx.db.query("aiExecutions").collect())).toEqual([]);
  });

  it("refuses a file of the wrong size, and stopping leaves nothing behind", async () => {
    const setId = await start(s, [FOUR[0]], { sizes: ["1x1"] });
    const [{ id }] = (await see(s, setId)).items;
    const a = await render(s, setId, id, "1x1", { lose: true });
    await s.as.mutation(api.marketingCreativeSets.finishRender, { ...co(), renderId: a.renderId, token: a.token!, files: [{ storageId: await put(s), width: 500, height: 500 }] });
    expect((await see(s, setId)).items[0].files[0]).toMatchObject({ state: "failed" });
    const b = await render(s, setId, id, "1x1", { lose: true });
    await s.as.mutation(api.marketingCreativeSets.reportRender, { ...co(), renderId: b.renderId, token: b.token!, state: "cancelled" });
    expect((await see(s, setId)).items[0].files[0]).toMatchObject({ state: "cancelled", problem: "Stopped. Nothing was charged." });
  });

  it("an AI illustration is one job per press, needs the allowance, and is used only when put in", async () => {
    vi.stubEnv("OPENAI_API_KEY", "sk-not-real");
    const setId = await start(s, [FOUR[1]], { sizes: ["1x1"] });
    const [{ id }] = (await see(s, setId)).items;
    const ask = (press: string) => s.as.mutation(api.marketingCreativeSets.makePicture, { ...co(), setId, itemId: id, prompt: "A bright, tidy kitchen", press });
    await ask("press-0001");
    await ask("press-0001");
    const jobs = await s.t.run((ctx) => ctx.db.query("mediaJobs").collect());
    expect(jobs).toHaveLength(1);
    expect(await s.t.run(async (ctx) => (await ctx.db.query("mediaAllowances").first())!.imagesReserved)).toBe(1);
    // Finished twice: counted once, and not put into the ad by itself.
    for (let i = 0; i < 2; i += 1) await s.t.mutation(internal.media.complete, { jobId: jobs[0]._id, outputs: [{ storageId: await put(s), contentType: "image/png", size: 68 }] });
    await finishFileChecks(s.t);
    expect(await s.t.run(async (ctx) => ctx.db.query("mediaAllowances").first())).toMatchObject({ imagesReserved: 0, imagesUsed: 1 });
    let [item] = (await see(s, setId)).items;
    expect(item).toMatchObject({ missing: "photo", picture: { state: "completed" } });
    await edit(s, setId, id, () => ({ photoId: item.picture!.assetId! }));
    [item] = (await see(s, setId)).items;
    expect(item).toMatchObject({ missing: "none", disclosure: "AI-generated image" });
    vi.stubEnv("MEDIA_IMAGES_PER_MONTH", "1");
    expect(await words(ask("press-0002"))).toMatch(/month|allowance|limit/i);
  });
});

describe("words from Marketing's writer", () => {
  it("keeps locked words, drops what breaks a rule, and charges only when something was kept", async () => {
    vi.stubEnv("MARKETING_MODEL", "mock");
    const setId = await start(s, [FOUR[0], FOUR[3], { style: "service_carousel", treatment: "cards" }]);
    const { items } = await see(s, setId);
    await ops(s, setId, [{ op: "lock", itemId: items[0].id, on: true }]);
    const ad = (id: string, hook: string) => ({ id, hook, line: "Recurring home cleaning", primaryText: "Tell us about your home to see your price.", headline: "Recurring home cleaning", description: "See your price", spoken: [], cards: [] });
    mockMarketingDrafter.concepts = (input) => {
      expect(input.keepOpenings).toEqual([items[0].content!.hook]);
      return { ads: [ad(items[0].id, "Changed a locked ad"), ad(items[1].id, "Your floors, on a schedule."), ad(items[2].id, "Award-winning cleaners, 50% off")] };
    };
    const begun = await s.as.mutation(api.marketingCreativeSets.rewrite, { ...co(), setId });
    expect(begun.state).toBe("queued");
    expect((await s.as.mutation(api.marketingCreativeSets.rewrite, { ...co(), setId })).repeated).toBe(true);
    await work(s.t, 2);
    const after = await see(s, setId);
    expect(after.writer.run).toMatchObject({ state: "complete", result: "New words for 1 ad. 1 kept its own." });
    expect(after.items.map((i) => [i.content!.hook === items.find((x) => x.id === i.id)!.content!.hook, i.origin])).toEqual([[true, "draft"], [false, "agent"], [true, "draft"]]);
  });
});

describe("approval and the brief", () => {
  it("is withdrawn by new words, and a shared change asks before it withdraws the rest", async () => {
    const setId = await start(s, [FOUR[0], FOUR[3]], { sizes: ["1x1"] });
    const { items, brief } = await see(s, setId);
    expect(await words(approveAds(s, setId, [items[0].id]))).toMatch(/Make every size/);
    await makeAll(s, setId);
    await approveAds(s, setId, items.map((i) => i.id));
    await edit(s, setId, items[0].id, () => ({ line: "Weekly or every two weeks" }));
    let seen = await see(s, setId);
    expect(seen.items.map((i) => i.approved)).toEqual([false, true]);
    const changed = { ...brief, destination: { kind: "website" as const, url: "https://maple.example/quote", label: "maple.example" } };
    expect(await words(ops(s, setId, [{ op: "brief", brief: changed }]))).toMatch(/withdraws the approval of one ad/);
    await ops(s, setId, [{ op: "brief", brief: changed }], true);
    seen = await see(s, setId);
    expect(seen.items.map((i) => i.approved)).toEqual([false, false]);
    expect(await s.t.run(async (ctx) => (await ctx.db.query("mediaAssets").collect()).filter((a) => a.adApproval?.state === "approved").length)).toBe(1);
  });

  it("another company, and someone without the role, can't see, change, attach or take a set", async () => {
    const setId = await start(s, [FOUR[0]], { sizes: ["1x1"] });
    const [{ id, revisionId }] = (await see(s, setId)).items;
    const other = await company(s.t, "owner-b", "Other Cleaning");
    billing.seed(other.companyId, { plan: "operate", grant: 1000 });
    await s.t.action(internal.billing.syncCompany, { companyId: other.companyId });
    const as = other.as;
    expect(await as.query(api.marketingCreativeSets.get, { companyId: other.companyId, setId })).toBeNull();
    expect(await as.query(api.marketingCreativeSets.exportSet, { companyId: other.companyId, setId })).toBeNull();
    expect(await words(as.query(api.marketingCreativeSets.get, { companyId: s.companyId, setId }))).not.toBe("nothing was refused");
    expect(await words(as.mutation(api.marketingCreativeSets.startRender, { companyId: other.companyId, setId, itemId: id, revisionId: revisionId!, size: "1x1" }))).toMatch(/Not found/);
    const theirs = await as.mutation(api.marketingLaunches.start, { companyId: other.companyId, request: "Get me cleaning clients on Facebook, $30 a day for two weeks" });
    const l = (await as.query(api.marketingLaunches.get, { companyId: other.companyId, launchId: theirs }))!;
    expect(await words(as.mutation(api.marketingLaunches.edit, { companyId: other.companyId, launchId: theirs, version: l.version, edits: [{ op: "creative_set", setId }] }))).toMatch(/isn't here/);
    const office = await addMember(s.t, s.as, s.companyId, "office-o", "office");
    const desk = (office as { as?: Maple["as"] }).as ?? s.t.withIdentity({ subject: "office-o", issuer: "https://clerk.test", tokenIdentifier: "https://clerk.test|office-o" });
    expect(await words(desk.mutation(api.marketingCreativeSets.create, { ...co(), mix: [FOUR[0]] }))).not.toBe("nothing was refused");
    expect(await words(desk.query(api.marketingCreativeSets.exportSet, { ...co(), setId }))).not.toBe("nothing was refused");
  });
});

describe("in Launch ads", () => {
  const META = "Get me recurring home cleaning clients in Baltimore on Facebook, $30 a day for two weeks starting today";
  async function mixed() {
    const launchId = await draft(s, META);
    const setId = await start(s, [FOUR[0], FOUR[3], { style: "service_carousel", treatment: "cards" }], { sizes: ["4x5", "1x1", "9x16"], launchId });
    await makeAll(s, setId);
    const { items } = await see(s, setId);
    await approveAds(s, setId, items.map((i) => i.id));
    await editBy(s, launchId, [{ op: "creative_set", setId }]);
    return { launchId, setId, items: (await see(s, setId)).items };
  }

  it("shows what can run, picks nothing by itself, and carries the exact ad through edits and undo", async () => {
    const { launchId, setId, items } = await mixed();
    const shown = (await s.as.query(api.marketingCreativeSets.forLaunch, { ...co(), launchId }))!;
    expect(shown.set!.rows.map((r) => r.standingWords)).toEqual(["Ready for launch", "Export only", "Export only"]);
    expect(shown.set!.rows[1].why).toMatch(/video ads/);
    expect(shown.pick).toBeNull();
    let v = await view(s, launchId);
    expect(v.channels[0].copy.photo).toBeNull();
    expect(v.channels[0].checks.find((c) => c.id === "photo")).toMatchObject({ state: "blocked" });
    // A video or a vertical picture is refused, never turned into something else.
    expect(await words(editBy(s, launchId, [{ op: "creative", itemId: items[1].id, revisionId: items[1].revisionId, size: "1x1" }]))).toMatch(/single picture/);
    expect(await words(editBy(s, launchId, [{ op: "creative", itemId: items[0].id, revisionId: items[0].revisionId, size: "9x16" }]))).toMatch(/single picture/);
    // Meta crops a picture taller than square, and these have words on them.
    expect(await words(editBy(s, launchId, [{ op: "creative", itemId: items[0].id, revisionId: items[0].revisionId, size: "4x5" }]))).toMatch(/square size/);
    await editBy(s, launchId, [{ op: "creative", itemId: items[0].id, revisionId: items[0].revisionId, size: "1x1" }]);
    v = await view(s, launchId);
    expect(v.channels[0].copy).toMatchObject({ headlines: [items[0].content!.headline], text: items[0].content!.primaryText });
    expect(v.plan.dailyCents).toBe(3000);
    // Changing the days keeps the ad; undo brings back the plan without it, and going back restores it.
    await editBy(s, launchId, [{ op: "dates", days: 20 }]);
    v = await view(s, launchId);
    expect(v.brief.creative).toMatchObject({ setId, pick: { number: 1, size: "1x1" } });
    const withPick = v.version;
    await s.as.mutation(api.marketingLaunches.restore, { ...co(), launchId, number: withPick - 2 });
    expect((await view(s, launchId)).brief.creative).toEqual({ setId });
    await s.as.mutation(api.marketingLaunches.restore, { ...co(), launchId, number: withPick });
    expect((await view(s, launchId)).brief.creative!.pick).toMatchObject({ itemId: items[0].id });
    // Without the set, its picture and words go too: the launch never keeps an ad nobody is checking.
    await editBy(s, launchId, [{ op: "creative_set", setId: null }]);
    v = await view(s, launchId);
    expect(v.brief.creative).toBeUndefined();
    expect(v.channels[0].copy.photo).toBeNull();
    expect(v.channels[0].copy.headlines).toEqual(["Recurring Home Cleaning in Baltimore"]);
  });

  it("runs one ad on one budget, paused until the Owner allows it, and credits only that ad", async () => {
    await connectMeta(s, { form: false });
    const { launchId, setId, items } = await mixed();
    await editBy(s, launchId, [{ op: "creative", itemId: items[0].id, revisionId: items[0].revisionId, size: "1x1" }]);
    await approve(s, launchId);
    const made = (kind: "campaigns" | "adsets" | "ads" | "adcreatives") => s.ads.madeOf(kind as never);
    expect([made("campaigns").length, made("adsets").length, made("ads").length]).toEqual([1, 1, 1]);
    expect(made("campaigns")[0].fields.status).toBe("PAUSED");
    let rows = (await s.as.query(api.marketingCreativeSets.results, { ...co(), setId }))!.rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ itemId: items[0].id, version: 1, ran: false, spendCents: null, costPerBookedCents: null });
    expect(rows[0].platform.adId).toBeTruthy();
    await authorize(s, launchId);
    expect(made("campaigns")[0].fields.status).toBe("ACTIVE");
    rows = (await s.as.query(api.marketingCreativeSets.results, { ...co(), setId }))!.rows;
    expect(rows[0]).toMatchObject({ ran: true, booked: 0, costPerBookedCents: null });
  });

  it("a permission withdrawn after approval stops it right before Meta is told", async () => {
    await connectMeta(s, { form: false });
    const launchId = await draft(s, META);
    const photo = await asset(s, { label: "Clean kitchen" });
    const setId = await start(s, [FOUR[1]], { sizes: ["1x1"], launchId });
    const [{ id }] = (await see(s, setId)).items;
    await edit(s, setId, id, () => ({ photoId: photo }));
    await makeAll(s, setId);
    await approveAds(s, setId, [id]);
    const { items } = await see(s, setId);
    await editBy(s, launchId, [{ op: "creative_set", setId }, { op: "creative", itemId: id, revisionId: items[0].revisionId, size: "1x1" }]);
    // Approved, and withdrawn before the worker gets to it: Meta is never asked for anything.
    const { key } = await view(s, launchId);
    await s.as.mutation(api.marketingLaunches.approve, { ...co(), launchId, key });
    await s.as.mutation(api.creative.withdrawMarketingPermission, { ...co(), assetId: photo });
    await work(s.t);
    expect(s.ads.madeOf("campaigns")).toEqual([]);
    // Given back, made again and approved again, it is prepared. Withdrawn then, the spending can't be allowed.
    await s.as.mutation(api.creative.grantMarketingPermission, { ...co(), assetId: photo, note: "They agreed again" });
    await approveAds(s, setId, [id]);
    await approve(s, launchId);
    expect(s.ads.madeOf("campaigns")).toHaveLength(1);
    await s.as.mutation(api.creative.withdrawMarketingPermission, { ...co(), assetId: photo });
    expect(await words(authorize(s, launchId))).toMatch(/permission/);
    expect(s.ads.madeOf("campaigns")[0].fields.status).toBe("PAUSED");
  });

  it("an ad approved for another page can't be picked, and Google Search stays words only", async () => {
    const { launchId, items, setId } = await mixed();
    const { brief } = await see(s, setId);
    await ops(s, setId, [{ op: "brief", brief: { ...brief, destination: { kind: "website", url: "https://maple.example/quote", label: "maple.example" } } }], true);
    await approveAds(s, setId, items.map((i) => i.id));
    expect(await words(editBy(s, launchId, [{ op: "creative", itemId: items[0].id, revisionId: items[0].revisionId, size: "1x1" }]))).toMatch(/approved for people going to/);
    const google = await draft(s, "Get me recurring home cleaning clients in Baltimore on Google, $30 a day for two weeks starting today");
    await editBy(s, google, [{ op: "creative_set", setId }]);
    expect(await words(editBy(s, google, [{ op: "creative", itemId: items[0].id, revisionId: items[0].revisionId, size: "1x1" }]))).toMatch(/words only/);
    expect((await view(s, google)).channels[0].checks.some((c) => c.id === "creative")).toBe(false);
  });
});
