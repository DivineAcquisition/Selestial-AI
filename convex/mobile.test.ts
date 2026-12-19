/**
 * @vitest-environment edge-runtime
 *
 * The mobile app's backend, end to end on test records: the development seed and its refusals, the owner's Home
 * card, the first two-phone path (the owner offers through Dispatch, the cleaner accepts in My Work, checks in,
 * ticks the checklist, adds a photo, checks out and submits, and the owner sees the same evidence), the in-app
 * notices, and device registration with its revocations. No text, email or push leaves the test.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, finishFileChecks, person, refusal, start, type T } from "../tests/harness";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { seedRefusal } from "./mobileDevSeed";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
// Tuesday March 2, 2027, 9:00 in New York (UTC-5 on that date).
const MORNING = Date.UTC(2027, 2, 2, 14, 0);
const DEV_URL = "https://terrific-test-123.convex.cloud";
const OWNER = person("owner-novara");
const CLEANER = person("avery");

function withDevBackend<R>(work: () => Promise<R>): Promise<R> {
  const before = { url: process.env.CONVEX_CLOUD_URL, seed: process.env.MOBILE_DEV_SEED };
  process.env.CONVEX_CLOUD_URL = DEV_URL;
  process.env.MOBILE_DEV_SEED = "on";
  return work().finally(() => {
    if (before.url === undefined) delete process.env.CONVEX_CLOUD_URL;
    else process.env.CONVEX_CLOUD_URL = before.url;
    if (before.seed === undefined) delete process.env.MOBILE_DEV_SEED;
    else process.env.MOBILE_DEV_SEED = before.seed;
  });
}

async function seed(t: T) {
  return withDevBackend(() =>
    t.mutation(internal.mobileDevSeed.run, { ownerUserId: OWNER.subject, ownerIssuer: OWNER.issuer, ownerEmail: OWNER.email, ownerName: "Morgan Novara", cleanerEmail: CLEANER.email }),
  );
}

async function portalToken(owner: ReturnType<T["withIdentity"]>, companyId: Id<"companies">, cleanerId: Id<"cleaners">) {
  const invited = (await owner.mutation(api.portalAccess.invite, { companyId, cleanerId, channel: "email" })) as { linkId?: Id<"portalLinks"> };
  const { url } = await owner.mutation(api.portalAccess.reveal, { companyId, linkId: invited.linkId! });
  return url.split("/c/portal/")[1]!;
}

const INSTALL = "install_0123456789abcdef";
const TOKEN = "ExponentPushToken[abcdefghij0123456789]";

describe("mobile backend", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(MORNING);
    process.env.ACTION_LINK_SECRET = "test-only-secret-for-action-links-0123456789";
    process.env.MESSAGING_PROVIDER = "mock";
    process.env.EMAIL_PROVIDER = "mock";
  });
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.ACTION_LINK_SECRET;
    delete process.env.MESSAGING_PROVIDER;
    delete process.env.EMAIL_PROVIDER;
  });

  it("refuses the seed on production and on a backend not known to be non-production", async () => {
    expect(seedRefusal({})).toMatch(/non-production/);
    expect(seedRefusal({ CONVEX_CLOUD_URL: "https://stoic-gazelle-731.convex.cloud", MOBILE_DEV_SEED: "on" })).toMatch(/non-production/);
    expect(seedRefusal({ CONVEX_CLOUD_URL: "https://api.selestial.io", MOBILE_DEV_SEED: "on" })).toMatch(/non-production/);
    expect(seedRefusal({ CONVEX_CLOUD_URL: DEV_URL })).toMatch(/MOBILE_DEV_SEED/);
    expect(seedRefusal({ CONVEX_CLOUD_URL: DEV_URL, MOBILE_DEV_SEED: "on" })).toBeNull();

    const t = start();
    // Without a deployment URL (the harness), the seed does nothing.
    await expect(t.mutation(internal.mobileDevSeed.run, { ownerUserId: OWNER.subject, ownerIssuer: OWNER.issuer, ownerEmail: OWNER.email, cleanerEmail: CLEANER.email })).rejects.toThrow(/non-production/);
    expect(await t.run((ctx) => ctx.db.query("companies").collect())).toHaveLength(0);
  });

  it("seeds once and adds one visit per run, writing to no customer or cleaner", async () => {
    const t = start();
    const first = await seed(t);
    const second = await seed(t);
    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    expect(second.companyId).toBe(first.companyId);
    expect(second.jobId).not.toBe(first.jobId);
    const rows = await t.run(async (ctx) => ({
      companies: await ctx.db.query("companies").collect(),
      cleaners: await ctx.db.query("cleaners").collect(),
      messages: await ctx.db.query("messages").collect(),
    }));
    expect(rows.companies).toHaveLength(1);
    expect(rows.cleaners).toHaveLength(1);
    // Nothing is addressed to the synthetic customer or cleaner. The Owner's own notices follow the backend's usual
    // rules (a non-production backend delivers only to TEST_RECIPIENTS).
    expect(rows.messages.every((m) => m.purpose === "member_notice" && m.to === OWNER.email)).toBe(true);
  });

  it("runs the first two-phone visit: offer, accept, check in, checklist, photo, check out, submit, and the owner sees it", async () => {
    const t = start();
    const { companyId, cleanerId, jobId, startsAt } = await seed(t);
    const owner = t.withIdentity(OWNER);
    const cleaner = t.withIdentity(CLEANER);

    // The owner's phone: one context, Novara as Owner, and today's card with the visit next and its price booked.
    const mine = await owner.query(api.mobile.contexts, {});
    expect(mine.contexts).toEqual([expect.objectContaining({ kind: "office", companyId, role: "owner" })]);
    const home = await owner.query(api.mobile.ownerHome, { companyId, asOf: Date.now() });
    expect(home.book).toMatchObject({ value: { state: "measured", cents: 16000 }, visits: 1, next: 1, done: 0, active: 0, unstaffed: 1 });

    // The owner offers it through Dispatch to the eligible cleaner, at the pay Dispatch works out.
    const found = await owner.query(api.dispatch.candidates, { companyId, jobId });
    const avery = found.candidates.find((row) => row.cleanerId === cleanerId);
    expect(avery, JSON.stringify(found.excluded)).toBeTruthy();
    const assignmentId = await owner.mutation(api.assignments.offer, { companyId, jobId, cleanerId, payCents: avery!.pay!.payCents, respondBy: Date.now() + found.settings.offerWindowMinutes * MINUTE });

    // The cleaner's phone: connect My Work with the portal link (bound by the verified email), see the offer, accept.
    expect(await cleaner.query(api.mobile.contexts, {})).toMatchObject({ contexts: [] });
    const token = await portalToken(owner, companyId, cleanerId);
    expect((await cleaner.mutation(api.myWork.connect, { token })).companyId).toBe(companyId);
    expect((await cleaner.query(api.mobile.contexts, {})).contexts).toEqual([expect.objectContaining({ kind: "cleaner", companyId })]);
    const offers = (await cleaner.query(api.myWork.home, { companyId, asOf: Date.now() })).offers;
    expect(offers.map((row) => row.assignmentId)).toContain(assignmentId);
    const offerNotice = (await cleaner.query(api.mobile.cleanerNotices, { companyId })).notices.find((row) => row.kind === "offer");
    expect(offerNotice).toMatchObject({ target: { kind: "offer", assignmentId } });
    // A lock-screen notice names no customer, address or pay.
    expect(JSON.stringify(offerNotice)).not.toMatch(/Jordan|Example Ave|\$/);
    await cleaner.mutation(api.myWork.answer, { companyId, assignmentId, accept: true });

    // The owner's schedule and the web's Live Jobs read the same record.
    const day = await owner.query(api.fieldOps.day, { companyId, from: startsAt - 6 * HOUR, to: startsAt + 6 * HOUR });
    expect(day.visits.find((row) => row.jobId === jobId)?.field.dims.assignment).toBe("accepted");

    // The visit, at the house.
    vi.setSystemTime(startsAt + 2 * MINUTE);
    await cleaner.mutation(api.myWork.checkInVisit, { companyId, assignmentId });
    let visit = (await cleaner.query(api.myWork.visit, { companyId, assignmentId, asOf: Date.now() })).detail!;
    const items = visit.checklist;
    expect(items).toHaveLength(4);
    const photo = async (kind: "before" | "after" | "item", clientKey: string, itemId?: Id<"checklistItems">) => {
      const storageId = await t.run((ctx) => ctx.storage.store(new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, kind.length])], { type: "image/jpeg" })));
      return cleaner.mutation(api.myWork.attachPhotoVisit, { companyId, assignmentId, storageId, kind, clientKey, itemId });
    };
    const bathroom = items.find((item) => item.requiresPhoto)!;
    // An item that needs a photo can't be ticked without one.
    expect(await refusal(cleaner.mutation(api.myWork.setChecklistItemVisit, { companyId, assignmentId, itemId: bathroom.id, state: "done", expected: "pending" }))).toMatch(/photo/);
    await photo("item", "q-item-1", bathroom.id);
    // Replaying the same queued upload records it once.
    await photo("item", "q-item-1", bathroom.id);
    for (const item of items) await cleaner.mutation(api.myWork.setChecklistItemVisit, { companyId, assignmentId, itemId: item.id, state: "done", expected: "pending" });
    // A second phone that still thinks the item is pending is told, not overwritten.
    expect(await refusal(cleaner.mutation(api.myWork.setChecklistItemVisit, { companyId, assignmentId, itemId: items[0]!.id, state: "skipped", skipReason: "No time", expected: "pending" }))).toMatch(/already marked/);
    for (let i = 0; i < visit.required.before; i += 1) await photo("before", `q-before-${i}`);
    for (let i = 0; i < visit.required.after; i += 1) await photo("after", `q-after-${i}`);
    await finishFileChecks(t);

    vi.setSystemTime(startsAt + 100 * MINUTE);
    await cleaner.mutation(api.myWork.checkOutVisit, { companyId, assignmentId });
    visit = (await cleaner.query(api.myWork.visit, { companyId, assignmentId, asOf: Date.now() })).detail!;
    expect(visit.beforeSubmit).toEqual([]);
    await cleaner.mutation(api.myWork.submitVisit, { companyId, assignmentId, incomplete: false });

    // The owner sees the same evidence and the review's actual state.
    const drawer = await owner.query(api.fieldOps.visit, { companyId, jobId });
    expect(drawer.progress.checklist.every((item) => item.state === "done")).toBe(true);
    const itemPhotos = drawer.progress.photos.filter((row) => row.kind === "item");
    expect(itemPhotos).toHaveLength(1);
    expect(itemPhotos[0]).toMatchObject({ itemId: bathroom.id, by: "Avery Lane" });
    expect(drawer.quality.state).toBeTruthy();
    const after = await owner.query(api.mobile.ownerHome, { companyId, asOf: Date.now() });
    expect(after.book.awaitingReview + after.book.done).toBeGreaterThanOrEqual(1);

    // The cleaner's own earnings and profile: their own rows only, and no payment is inferred from the finished job.
    const earnings = await cleaner.query(api.myWork.earnings, { companyId, asOf: Date.now() });
    expect(earnings.totals.paidCents).toBe(0);
    expect(earnings.cleaner).toBe("Avery Lane");
    const profile = await cleaner.query(api.myWork.profile, { companyId, asOf: Date.now() });
    expect(profile).toMatchObject({ name: "Avery Lane", email: CLEANER.email, ended: false });
  });

  it("restricts the booked value to people with Reporting and keeps agent activity for managers", async () => {
    const t = start();
    const { companyId } = await seed(t);
    const owner = t.withIdentity(OWNER);
    const office = await addMember(t, owner, companyId, "desk", "office");
    // An office member whose access leaves out Reporting.
    await t.run(async (ctx) => {
      const member = (await ctx.db.query("members").collect()).find((row) => row.userId === "desk")!;
      await ctx.db.patch(member._id, { areas: ["operations"] });
    });
    const home = await office.query(api.mobile.ownerHome, { companyId, asOf: Date.now() });
    expect(home.book.visits).toBe(1);
    expect(home.activity).toBeNull();
    expect(home.book.value).toMatchObject({ state: "restricted", cents: null });
  });

  it("registers a phone only for a live membership or My Work binding, and revokes it when that ends", async () => {
    const t = start();
    const { companyId, cleanerId } = await seed(t);
    const owner = t.withIdentity(OWNER);
    const cleaner = t.withIdentity(CLEANER);
    const stranger = t.withIdentity(person("stranger"));
    const device = { companyId, installationId: INSTALL, expoToken: TOKEN, platform: "ios" as const, appEnv: "development", permission: "granted" as const };

    expect(await refusal(stranger.mutation(api.mobile.registerDevice, { ...device, context: "office" }))).toMatch(/not found/i);
    expect(await refusal(cleaner.mutation(api.mobile.registerDevice, { ...device, context: "cleaner" }))).toMatch(/not found/i);
    expect(await refusal(owner.mutation(api.mobile.registerDevice, { ...device, context: "office", appEnv: "production" }))).toBeTruthy();
    expect(await refusal(owner.mutation(api.mobile.registerDevice, { ...device, context: "office", expoToken: "not-a-token" }))).toBeTruthy();
    expect(await owner.mutation(api.mobile.registerDevice, { ...device, context: "office" })).toMatchObject({ push: true });
    // Registering again updates the same row.
    await owner.mutation(api.mobile.registerDevice, { ...device, context: "office" });
    const live = async () => (await t.run((ctx) => ctx.db.query("mobileInstallations").collect())).filter((row) => row.revokedAt === undefined);
    expect(await live()).toHaveLength(1);

    // The cleaner signs in on the same phone: the owner's row is revoked first.
    const token = await portalToken(owner, companyId, cleanerId);
    await cleaner.mutation(api.myWork.connect, { token });
    await cleaner.mutation(api.mobile.registerDevice, { ...device, context: "cleaner" });
    const rows = await t.run((ctx) => ctx.db.query("mobileInstallations").collect());
    expect(rows.find((row) => row.userId === OWNER.subject)).toMatchObject({ revokeReason: "account_changed" });
    expect(await live()).toEqual([expect.objectContaining({ userId: CLEANER.subject, audienceId: cleanerId })]);

    // The office disconnects My Work: the cleaner's phone row is revoked and My Work refuses.
    const access = await owner.query(api.portalAccess.access, { companyId, cleanerId });
    await owner.mutation(api.portalAccess.revokeMyWork, { companyId, accountId: access.myWork[0]!.accountId });
    expect(await live()).toHaveLength(0);
    expect(await refusal(cleaner.query(api.myWork.home, { companyId, asOf: Date.now() }))).toBeTruthy();
    expect((await cleaner.query(api.mobile.contexts, {})).contexts).toEqual([]);

    // Sign-out revokes only the signed-in person's rows.
    await owner.mutation(api.mobile.registerDevice, { ...device, context: "office" });
    expect(await stranger.mutation(api.mobile.unregisterDevice, { installationId: INSTALL })).toEqual({ revoked: 0 });
    expect(await owner.mutation(api.mobile.unregisterDevice, { installationId: INSTALL, reason: "signed_out" })).toEqual({ revoked: 1 });
    expect(await live()).toHaveLength(0);
  });

  it("pushes an offer to the cleaner's registered phone only when push is on, and drops a token Expo no longer knows", async () => {
    const t = start();
    const { companyId, cleanerId, jobId } = await seed(t);
    const owner = t.withIdentity(OWNER);
    const cleaner = t.withIdentity(CLEANER);
    await cleaner.mutation(api.myWork.connect, { token: await portalToken(owner, companyId, cleanerId) });
    await cleaner.mutation(api.mobile.registerDevice, { companyId, context: "cleaner", installationId: INSTALL, expoToken: TOKEN, platform: "android", appEnv: "preview", permission: "granted" });
    const sent: { url: string; body: unknown }[] = [];
    vi.stubGlobal("fetch", async (url: string, init: { body: string }) => {
      sent.push({ url, body: JSON.parse(init.body) });
      return new Response(JSON.stringify({ data: [{ status: "error", message: "gone", details: { error: "DeviceNotRegistered" } }] }), { status: 200 });
    });
    process.env.MOBILE_PUSH = "on";
    try {
      const found = await owner.query(api.dispatch.candidates, { companyId, jobId });
      const avery = found.candidates.find((row) => row.cleanerId === cleanerId)!;
      await owner.mutation(api.assignments.offer, { companyId, jobId, cleanerId, payCents: avery.pay!.payCents, respondBy: Date.now() + found.settings.offerWindowMinutes * MINUTE });
      vi.advanceTimersByTime(1);
      await t.finishInProgressScheduledFunctions();
    } finally {
      delete process.env.MOBILE_PUSH;
      vi.unstubAllGlobals();
    }
    expect(sent).toHaveLength(1);
    expect(sent[0]!.url).toBe("https://exp.host/--/api/v2/push/send");
    const [message] = sent[0]!.body as { to: string; title: string; body: string; data: Record<string, unknown> }[];
    expect(message!.to).toBe(TOKEN);
    // The push carries where to open, never a portal token, customer, address or pay.
    const content = { title: message!.title, body: message!.body, data: message!.data };
    expect(JSON.stringify(content)).not.toMatch(/Jordan|Example Ave|\$|portal|token/i);
    const notice = (await t.run((ctx) => ctx.db.query("mobileNotices").collect())).find((row) => row.kind === "offer")!;
    expect(notice.push.state).toBe("failed");
    const device = (await t.run((ctx) => ctx.db.query("mobileInstallations").collect()))[0]!;
    expect(device.invalidAt).toBeTypeOf("number");
  });

  it("reports which backend this is, for the app's environment check", async () => {
    const t = start();
    const env = await t.query(api.mobilePublic.environment, {});
    expect(env.contract).toBe(1);
  });
});
