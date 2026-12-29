/**
 * @vitest-environment edge-runtime
 *
 * What the owner and the crew see around a two-cleaner visit at a home, from the real queries over test records: the
 * Residential playbook before and after it is turned on, the fortnight's readiness, Live Jobs' visit detail through the
 * morning, and the cleaner's own page. With RESIDENTIAL_SCREENS_OUT set to a path, the answers are written there;
 * tests/fixtures/residentialScreens.json is what residential-playbook.test.tsx and tests/visual/residential.mjs draw.
 */
import { writeFileSync } from "node:fs";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { dispatchTestEnv, flush, linkFor, PHONES, setup } from "../tests/dispatchHarness";
import { dispatchJob, HOUR, JOB_END, JOB_START, NOW } from "../tests/harness";
import { api, internal } from "./_generated/api";
import { RESIDENTIAL_PRESET } from "./lib/dispatch/residential";
import { resetMockProvider } from "./lib/messaging/provider";

// The first test loads the whole backend, which can take longer than the default five seconds on a cold machine.
vi.setConfig({ testTimeout: 30_000 });

const MINUTE = 60_000;
const at = (clock: string) => {
  const [hours, minutes] = clock.split(":").map(Number);
  return JOB_START + ((hours! - 10) * 60 + minutes!) * MINUTE;
};

describe("The screens around a visit at a home", () => {
  let undo = () => {};
  beforeEach(() => {
    undo = dispatchTestEnv();
    resetMockProvider();
  });
  afterEach(() => undo());

  it("shows who accepted, who left, what went and to whom, and what Dispatch does next and when", async () => {
    const s = await setup(["Lena", "Rosa"]);
    const { companyId } = s;
    await s.autonomous();
    const args = { companyId, asOf: NOW, settings: RESIDENTIAL_PRESET.settings, policy: RESIDENTIAL_PRESET.policy };
    // Another visit that day, close to this one, so the time between visits has something to say.
    const off = { view: await s.as.query(api.dispatchPlaybook.view, { companyId }), preview: null as unknown };
    const jobId = await s.as.mutation(api.jobs.create, { companyId, ...s.place, serviceType: "Standard clean", scope: "Two bedrooms, one bathroom", startsAt: JOB_START, endsAt: JOB_END, priceCents: 24000, requiredCrew: 2 });
    await flush(s.t);
    const tokens = {} as Record<"Lena" | "Rosa", string>;
    for (const name of ["Lena", "Rosa"] as const) {
      tokens[name] = (await s.t.mutation(api.links.acceptOffer, { token: linkFor(PHONES[name], "offer") })).jobToken!;
      await flush(s.t);
    }
    const second = await dispatchJob(s.as, companyId, s.place, { startsAt: JOB_END + 45 * MINUTE, endsAt: JOB_END + 2 * HOUR });
    await s.t.run(async (ctx) => {
      // The second visit is at another home the map doesn't have, and an old import nobody has released.
      const property = (await ctx.db.get(s.place.propertyId))!;
      const { _id, _creationTime, ...rest } = property;
      void _id;
      void _creationTime;
      const other = await ctx.db.insert("properties", { ...rest, address: { ...rest.address, line1: "9 Barton Hills Dr" } });
      await ctx.db.patch(second, { propertyId: other });
    });
    off.preview = await s.as.query(api.dispatchPlaybook.preview, args);

    await s.as.mutation(api.dispatchPlaybook.apply, { companyId, settings: args.settings, policy: args.policy, expectedRevision: null });
    const readiness = await s.as.query(api.dispatchReadiness.upcoming, { companyId, asOf: NOW });
    const watch = async (time: number) => {
      vi.setSystemTime(time);
      await s.t.mutation(internal.dispatchOps.watch, { jobId });
      await flush(s.t);
    };
    const visit = () => s.as.query(api.fieldOps.visit, { companyId, jobId });
    const page = (name: "Lena" | "Rosa") => s.t.query(api.links.job, { token: tokens[name], asOf: Date.now() });

    await watch(JOB_START - 24 * HOUR + MINUTE);
    const asked = await page("Lena");
    expect(asked.detail!.before).toMatchObject({ canReconfirm: true });
    await s.t.mutation(api.links.confirmAttendanceJob, { token: tokens.Lena });
    const before = await visit();
    expect(before.row.crew.map((row) => [row.name, row.reconfirmed !== null, row.next])).toEqual([
      ["Lena", true, { at: at("8:00"), key: "reminder", words: "Dispatch texts the reminder" }],
      ["Rosa", false, { at: at("8:00"), key: "reminder", words: "Dispatch texts the reminder" }],
    ]);
    // The customer was written to about it as well, apart from the crew.
    await s.t.run(async (ctx) => {
      await ctx.db.insert("messages", { companyId, purpose: "customer_message", customerId: s.place.customerId, jobId, to: "+15550199999", body: "Hi Dana, a heads up that we'll arrive at 10:00 AM tomorrow. See https://selestial.io/v/secret-visit-token", dedupeKey: "test:customer", status: "delivered", attempts: 1, queuedAt: Date.now(), sentAt: Date.now(), deliveredAt: Date.now() } as never);
    });
    await watch(at("8:00"));
    await watch(at("9:30"));
    const ready = await page("Lena");
    expect(ready.detail!.before).toMatchObject({ canSayOnTheWay: true, canReconfirm: false });
    await s.t.mutation(api.links.onMyWayJob, { token: tokens.Lena, etaMinutes: 20 });
    const onTheWay = await page("Lena");
    await watch(at("9:46"));
    const flagged = await visit();
    expect(flagged.row.field.attention.map((row) => row.code)).toEqual(["departure"]);
    vi.setSystemTime(at("9:52"));
    await s.t.mutation(api.links.reportDelayJob, { token: tokens.Rosa, etaMinutes: 33, reason: "Flat tire" });
    await flush(s.t);
    const late = await visit();
    expect(late.row.crew.find((row) => row.name === "Rosa")).toMatchObject({ next: { at: at("10:35"), key: "missing_check_in" } });
    expect(late.waiting.map((row) => row.title)).toEqual(expect.arrayContaining(["Tell Dana Whitfield their cleaner is running late"]));
    vi.setSystemTime(at("9:57"));
    await s.t.mutation(api.links.checkInJob, { token: tokens.Lena });
    await flush(s.t);
    await watch(at("10:36"));
    const missing = await visit();
    const rosa = missing.row.crew.find((row) => row.name === "Rosa")!;
    expect(rosa).toMatchObject({ arrival: "cleaner_asked", steps: { deadlineAt: at("10:25"), alertAt: at("10:41") } });

    // Both cleaners' texts and the customer's message are all there, apart, in order, with no link in any of them.
    expect(missing.said.map((row) => `${row.to}:${row.name}:${row.what}`)).toEqual(expect.arrayContaining(["cleaner:Lena:Job reminder", "cleaner:Rosa:On-the-way question", "cleaner:Rosa:Check-in nudge", "customer:Dana Whitfield:Message"]));
    expect(missing.said.map((row) => row.at)).toEqual([...missing.said.map((row) => row.at)].sort((a, b) => a - b));
    const written = JSON.stringify(missing.said);
    for (const secret of [tokens.Lena, tokens.Rosa, "secret-visit-token", "/c/job/", "https://"]) expect(written).not.toContain(secret);
    await s.t.run(async (ctx) => {
      const member = (await ctx.db.query("members").collect()).find((row) => row.companyId === companyId)!;
      await ctx.db.patch(member._id, { role: "office" });
    });
    const office = await visit();
    expect(JSON.stringify(office.said)).not.toMatch(/Est\. pay \$/);
    expect(office.visit.accessInstructions).toBeNull();
    await s.t.run(async (ctx) => {
      const member = (await ctx.db.query("members").collect()).find((row) => row.companyId === companyId)!;
      await ctx.db.patch(member._id, { role: "owner" });
    });

    const on = { view: await s.as.query(api.dispatchPlaybook.view, { companyId }), preview: await s.as.query(api.dispatchPlaybook.preview, args) };
    const out = process.env.RESIDENTIAL_SCREENS_OUT;
    if (out) writeFileSync(out, JSON.stringify({ now: { planning: NOW, before: JOB_START - 24 * HOUR + 2 * MINUTE, flagged: at("9:46"), late: at("9:52"), missing: at("10:36") }, off, on, readiness, visit: { before, flagged, late, missing }, cleaner: { asked, ready, onTheWay } }, null, 1));
  });
});
