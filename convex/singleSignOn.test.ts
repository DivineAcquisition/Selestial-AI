/**
 * @vitest-environment edge-runtime
 *
 * Single sign-on, against a stand-in for DNS and the sign-in service. What matters: nobody gets a domain they can't prove,
 * nothing turns on untested, the Owner is never locked out, and a job that dies leaves the page telling the truth.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addMember, company, loseJob, person, refusal, start, sweepAfter, type T } from "../tests/harness";
import { api, internal } from "./_generated/api";
import { PLAN_FEATURES, planIdFromAutumn, planIncludesFeature } from "./lib/billing/catalog";
import { domainFrom, textOf } from "./lib/sso/domain";
import { testProblem } from "./lib/sso/clerk";

const XML = '<md:EntityDescriptor xmlns:md="urn:oasis:names:tc:SAML:2.0:metadata" entityID="https://idp.test"></md:EntityDescriptor>';
const YEAR = 365 * 86_400_000;

type Remote = { id: string; active: boolean; name: string; domains: string[]; provider: string; saml: Record<string, unknown> };
function outside() {
  const dns = new Map<string, string[]>();
  const made = new Map<string, Remote>();
  const bypass = new Set<string>();
  const state = { dns, made, bypass, runs: [] as Record<string, unknown>[], calls: [] as string[], fail: null as null | { match: RegExp; status: number; times: number }, dnsDown: false, certificateEndsAt: Date.now() + YEAR };
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const shown = (row: Remote) => ({ id: row.id, active: row.active, name: row.name, domains: row.domains, saml_connection: { acs_url: `https://clerk.test/acs/${row.id}`, sp_entity_id: `https://clerk.test/${row.id}`, ...row.saml } });
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    if (url.hostname === "cloudflare-dns.com" || url.hostname === "dns.google") {
      if (state.dnsDown) return json({}, 503);
      const answers = dns.get(url.searchParams.get("name")!) ?? [];
      return json({ Status: answers.length ? 0 : 3, Answer: answers.map((data) => ({ type: 16, data })) });
    }
    if (url.hostname !== "api.clerk.com") throw new Error(`unexpected call to ${url.hostname}`);
    const path = url.pathname.replace("/v1", "");
    state.calls.push(`${method} ${path}`);
    if (state.fail && state.fail.times > 0 && state.fail.match.test(`${method} ${path}`)) {
      state.fail.times -= 1;
      return json({ errors: [{ code: "nope" }] }, state.fail.status);
    }
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    if (path === "/sso_bypass_allowlist_users") return bypass.add(String(body.user_id)), json({}, 201);
    if (path.startsWith("/sso_bypass_allowlist_users/")) return bypass.delete(decodeURIComponent(path.split("/")[2])), json({});
    if (path === "/enterprise_connections" && method === "GET") return json({ data: [...made.values()].map(shown), total_count: made.size });
    if (path === "/enterprise_connections") {
      const { name, domains, provider, active } = body as unknown as Remote;
      const row: Remote = { id: `ent_${made.size + 1}`, name, domains, provider, active, saml: {} };
      made.set(row.id, row);
      return json(shown(row));
    }
    const row = made.get(path.split("/")[2]);
    if (!row) return json({ errors: [{ code: "resource_not_found" }] }, 404);
    if (path.endsWith("/test_runs")) return method === "POST" ? json({ url: "https://clerk.test/try" }) : json({ data: state.runs, total_count: state.runs.length });
    if (method === "DELETE") return made.delete(row.id), json({});
    if (method === "PATCH") {
      if (typeof body.active === "boolean") row.active = body.active;
      if (body.saml) row.saml = { idp_sso_url: "https://idp.test/sso", idp_certificates: [{ expires_at: state.certificateEndsAt }] };
    }
    return json(shown(row));
  });
  return state;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(Date.UTC(2027, 0, 4, 15));
  vi.stubEnv("CLERK_SECRET_KEY", "sk_test_stand_in");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const finish = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);

async function setUp(domain = "brightside.com", opts: { offered?: boolean } = {}) {
  const world = outside();
  const t = start();
  const { as, companyId } = await company(t, "owner_a", "Brightside");
  await t.run(async (ctx) => {
    const staffId = await ctx.db.insert("staff", { userId: "staff_a", email: "sam@selestial.test", name: "Sam", role: "admin", status: "active", addedAt: Date.now(), addedBy: "console" });
    if (opts.offered !== false) await ctx.db.patch(companyId, { sso: { open: true, changedAt: Date.now(), changedBy: staffId } });
    const owner = (await ctx.db.query("members").collect()).find((row) => row.companyId === companyId)!;
    await ctx.db.patch(owner._id, { email: `owner@${domain}` });
  });
  const c = { companyId };
  const view = async () => (await as.query(api.singleSignOn.view, c)).connection!;
  const does = async (what: Promise<unknown>) => (await what, await finish(t), await view());
  return { world, t, as, companyId, c, view, does };
}
type S = Awaited<ReturnType<typeof setUp>>;

async function proved(s: S, domain = "brightside.com") {
  await s.as.mutation(api.singleSignOn.start, { ...s.c, domain });
  const { record } = await s.view();
  s.world.dns.set(record.name, ['"v=spf1 -all"', `"${record.value.slice(0, 20)}" "${record.value.slice(20)}"`]);
  return s.does(s.as.mutation(api.singleSignOn.prove, s.c));
}
async function tested(s: S) {
  await proved(s);
  await s.does(s.as.mutation(api.singleSignOn.connect, { ...s.c, provider: "okta" }));
  await s.does(s.as.mutation(api.singleSignOn.saveIdentity, { ...s.c, metadata: XML }));
  await s.does(s.as.mutation(api.singleSignOn.startTestSignIn, s.c));
  s.world.runs = [{ id: "r1", status: "success", parsed_user_info: { email_address: "Dana@Brightside.com" }, created_at: Date.now() }];
  return s.does(s.as.mutation(api.singleSignOn.checkTest, s.c));
}

describe("setting it up", () => {
  it("goes domain, identity provider, test, on, and off again", async () => {
    const s = await setUp();
    await addMember(s.t, s.as, s.companyId, "dana", "office");
    expect((await proved(s)).proved).toBe(true);
    const connected = await s.does(s.as.mutation(api.singleSignOn.connect, { ...s.c, provider: "okta" }));
    // Made switched off, with what the identity provider needs.
    expect([...s.world.made.values()][0]).toMatchObject({ active: false, domains: ["brightside.com"], provider: "saml_okta" });
    expect(connected.addresses).toEqual({ acsUrl: "https://clerk.test/acs/ent_1", entityId: "https://clerk.test/ent_1" });
    const known = await s.does(s.as.mutation(api.singleSignOn.saveIdentity, { ...s.c, metadata: "https://idp.test/metadata.xml" }));
    expect(known.certificateEndsAt).toBe(s.world.certificateEndsAt);
    expect(await refusal(s.as.mutation(api.singleSignOn.turnOn, s.c))).toMatch(/Test it first/);
    expect((await s.does(s.as.mutation(api.singleSignOn.startTestSignIn, s.c))).testUrl).toBe("https://clerk.test/try");
    s.world.runs = [{ id: "r1", status: "success", parsed_user_info: { email_address: "dana@brightside.com" }, created_at: Date.now() }];
    expect((await s.does(s.as.mutation(api.singleSignOn.checkTest, s.c))).testedAs).toBe("dana@brightside.com");
    const on = await s.does(s.as.mutation(api.singleSignOn.turnOn, s.c));
    expect(on.onAt).not.toBeNull();
    expect(on.people).toEqual({ onDomain: 1, elsewhere: 1 });
    expect([...s.world.made.values()][0].active).toBe(true);
    // The Owner keeps a way in that doesn't depend on the identity provider.
    expect([...s.world.bypass]).toEqual(["owner_a"]);
    const off = await s.does(s.as.mutation(api.singleSignOn.turnOff, s.c));
    expect([off.onAt, [...s.world.made.values()][0].active]).toEqual([null, false]);
    await s.as.mutation(api.singleSignOn.remove, s.c);
    await finish(s.t);
    expect([(await s.as.query(api.singleSignOn.view, s.c)).connection, s.world.made.size]).toEqual([null, 0]);
    // Who did it is on the record.
    const types = await s.t.run(async (ctx) => (await ctx.db.query("events").collect()).filter((row) => row.type.startsWith("security.sso_")).map((row) => [row.type, row.actor.kind]));
    expect(types).toEqual(["started", "provider_changed", "on", "off", "removed"].map((what) => [`security.sso_${what}`, "member"]));
  });

  it("makes nothing for a domain that isn't proved", async () => {
    const s = await setUp();
    await s.as.mutation(api.singleSignOn.start, { ...s.c, domain: "brightside.com" });
    expect(await refusal(s.as.mutation(api.singleSignOn.connect, { ...s.c, provider: "okta" }))).toMatch(/Prove the domain/);
    const { record } = await s.view();
    // Another company's code, or this one in the wrong place, proves nothing.
    s.world.dns.set(record.name, ['"selestial-sign-in=somebody-else"']);
    s.world.dns.set("brightside.com", [`"${record.value}"`]);
    const checked = await s.does(s.as.mutation(api.singleSignOn.prove, s.c));
    expect([checked.proved, checked.problem]).toEqual([false, expect.stringMatching(/can't see the record/)]);
    s.world.dnsDown = true;
    expect((await s.does(s.as.mutation(api.singleSignOn.prove, s.c))).problem).toMatch(/couldn't look up/);
    expect(s.world.calls).toEqual([]);
  });

  it("gives one domain to one company, and says so only to someone who has proved it", async () => {
    const s = await setUp();
    await tested(s);
    const other = await company(s.t, "owner_b", "Copycat");
    await s.t.run(async (ctx) => ctx.db.patch(other.companyId, { sso: (await ctx.db.get(s.companyId))!.sso }));
    const c = { companyId: other.companyId };
    await other.as.mutation(api.singleSignOn.start, { ...c, domain: "brightside.com" });
    expect(await refusal(other.as.mutation(api.singleSignOn.connect, { ...c, provider: "okta" }))).toMatch(/Prove the domain/);
    const record = (await other.as.query(api.singleSignOn.view, c)).connection!.record;
    s.world.dns.set(record.name, [`"${record.value}"`]);
    await other.as.mutation(api.singleSignOn.prove, c);
    await finish(s.t);
    expect(await refusal(other.as.mutation(api.singleSignOn.connect, { ...c, provider: "okta" }))).toMatch(/Another Selestial company/);
  });

  it("wants a working test that signs in someone on the domain, made since the provider last changed", async () => {
    const s = await setUp();
    await tested(s);
    // A changed provider throws the old test away.
    const changed = await s.does(s.as.mutation(api.singleSignOn.saveIdentity, { ...s.c, metadata: XML }));
    expect(changed.testedAt).toBeNull();
    vi.setSystemTime(Date.now() + 600_000);
    await s.does(s.as.mutation(api.singleSignOn.startTestSignIn, s.c));
    expect((await s.does(s.as.mutation(api.singleSignOn.checkTest, s.c))).problem).toMatch(/hasn't finished/);
    const run = (row: object) => (s.world.runs = [{ id: "r2", created_at: Date.now(), ...row }]);
    run({ status: "success", parsed_user_info: { email_address: "someone@else.com" } });
    expect((await s.does(s.as.mutation(api.singleSignOn.checkTest, s.c))).problem).toMatch(/isn't on brightside.com/);
    run({ status: "failed", logs: [{ level: "error", message: "Signature could not be verified" }] });
    const failed = await s.does(s.as.mutation(api.singleSignOn.checkTest, s.c));
    expect([failed.problem, failed.testedAt]).toEqual([expect.stringMatching(/certificate/), null]);
    expect(testProblem({ id: "x", status: "failed", created_at: 0 })).toMatch(/didn't work/);
  });
});

describe("who may", () => {
  it("is the Owner of a company it is offered to, signed in recently", async () => {
    const s = await setUp("brightside.com", { offered: false });
    expect(await refusal(s.as.mutation(api.singleSignOn.start, { ...s.c, domain: "brightside.com" }))).toMatch(/isn't part of your plan/);
    const ready = await setUp();
    const stale = ready.t.withIdentity(person("owner_a", { fva: [45, -1] }));
    expect(await refusal(stale.mutation(api.singleSignOn.start, { ...ready.c, domain: "brightside.com" }))).toMatch(/confirm it's you/);
    const manager = await addMember(ready.t, ready.as, ready.companyId, "manager", "manager");
    expect(await refusal(manager.query(api.singleSignOn.view, ready.c))).toMatch(/Not allowed/);
    await tested(ready);
    for (const ask of [api.singleSignOn.turnOn] as const) expect(await refusal(stale.mutation(ask, ready.c))).toMatch(/confirm it's you/);
    expect(await refusal(stale.mutation(api.singleSignOn.saveIdentity, { ...ready.c, metadata: XML }))).toMatch(/confirm it's you/);
  });

  // Expand and Enterprise (which reads as Expand) have it, the Owner's decision. Until it is released only a test backend shows it.
  it("is offered by the plan once released, and by hand until then", async () => {
    const s = await setUp("brightside.com", { offered: false });
    const offered = async (plan: "operate" | "expand") => {
      await s.t.run((ctx) => ctx.db.patch(s.companyId, { plan }));
      return (await s.as.query(api.singleSignOn.view, s.c)).offered;
    };
    expect([planIdFromAutumn("enterprise_brightside"), planIncludesFeature("expand", "single_sign_on"), planIncludesFeature("operate", "single_sign_on")]).toEqual(["expand", true, false]);
    expect(await offered("expand")).toBe(PLAN_FEATURES.single_sign_on.built);
    vi.stubEnv("AUTUMN_SECRET_KEY", "am_sk_test_x");
    vi.stubEnv("UNRELEASED_FEATURES", "single_sign_on");
    expect([await offered("operate"), await offered("expand")]).toEqual([false, true]);
    await s.as.mutation(api.singleSignOn.start, { ...s.c, domain: "brightside.com" });
    // A plan without it: nothing new can be set up, and what is there can still be seen and turned off.
    expect(await offered("operate")).toBe(false);
    expect(await s.view()).toMatchObject({ domain: "brightside.com" });
  });

  it("can't change the provider while people sign in through it", async () => {
    const s = await setUp();
    await tested(s);
    await s.does(s.as.mutation(api.singleSignOn.turnOn, s.c));
    expect(await refusal(s.as.mutation(api.singleSignOn.saveIdentity, { ...s.c, metadata: XML }))).toMatch(/Turn single sign-on off first/);
    expect(await refusal(s.as.mutation(api.singleSignOn.remove, s.c))).toMatch(/Turn single sign-on off first/);
  });

  it("takes a company domain and nobody else's", () => {
    for (const typed of ["Brightside.com", "dana@brightside.com", "https://www.brightside.com/about", "brightside.com."]) expect(domainFrom(typed)).toEqual({ ok: true, domain: "brightside.com" });
    for (const typed of ["gmail.com", "dana@Outlook.com", "selestial.io", "mail.selestial.io", "brightside", "", "10.0.0.1", "bad_name.com"]) expect(domainFrom(typed).ok, typed).toBe(false);
    expect(textOf('"selestial-" "sign-in=abc"')).toBe("selestial-sign-in=abc");
  });

  it("takes Selestial's one test address only on a backend that isn't production", () => {
    const on = (backend: string | undefined, typed = "sso-test.selestial.io") => (vi.stubEnv("CONVEX_CLOUD_URL", backend), domainFrom(typed).ok);
    expect([on(undefined), on("https://stoic-gazelle-731.convex.cloud"), on("https://api.selestial.io"), on("https://some-test-backend.convex.cloud")]).toEqual([false, false, false, true]);
    expect([on("https://some-test-backend.convex.cloud", "selestial.io"), on("https://some-test-backend.convex.cloud", "a.sso-test.selestial.io")]).toEqual([false, false]);
  });

  it("never uses a live key off production", async () => {
    const s = await setUp();
    await proved(s);
    vi.stubEnv("CLERK_SECRET_KEY", "sk_live_real");
    vi.stubEnv("CONVEX_CLOUD_URL", "https://some-test-1.convex.cloud");
    expect((await s.does(s.as.mutation(api.singleSignOn.connect, { ...s.c, provider: "okta" }))).problem).toMatch(/isn't available right now/);
    expect(s.world.calls).toEqual([]);
  });
});

describe("when something goes wrong", () => {
  it("stays off if the Owner can't be given another way in", async () => {
    const s = await setUp();
    await tested(s);
    s.world.fail = { match: /POST \/sso_bypass/, status: 500, times: 1 };
    const tried = await s.does(s.as.mutation(api.singleSignOn.turnOn, s.c));
    expect([tried.onAt, tried.problem, [...s.world.made.values()][0].active]).toEqual([null, expect.stringMatching(/left off/), false]);
  });

  it("reads what is true after the job that was turning it on died", async () => {
    const s = await setUp();
    await tested(s);
    await s.as.mutation(api.singleSignOn.turnOn, s.c);
    await loseJob(s.t, "singleSignOn:work");
    expect((await s.view()).job).toBe("on");
    // A second press waits its turn while the first may still be running.
    expect(await refusal(s.as.mutation(api.singleSignOn.turnOn, s.c))).toMatch(/Still working/);
    await sweepAfter(s.t, 10 * 60_000);
    expect(await s.view()).toMatchObject({ job: null, onAt: null });
    // The same, when it had been turned on before the action died: the page finds out, and the Owner gets their other way in.
    await s.as.mutation(api.singleSignOn.turnOn, s.c);
    await loseJob(s.t, "singleSignOn:work");
    [...s.world.made.values()][0].active = true;
    await sweepAfter(s.t, 10 * 60_000);
    expect([(await s.view()).onAt !== null, [...s.world.bypass]]).toEqual([true, ["owner_a"]]);
  });

  it("takes up a connection made just before the job died, and never makes two", async () => {
    const s = await setUp();
    await proved(s);
    await s.as.mutation(api.singleSignOn.connect, { ...s.c, provider: "google" });
    await loseJob(s.t, "singleSignOn:work");
    s.world.made.set("ent_9", { id: "ent_9", name: "Brightside", domains: ["brightside.com"], provider: "saml_google", active: false, saml: {} });
    await sweepAfter(s.t, 10 * 60_000);
    expect((await s.view()).addresses?.acsUrl).toBe("https://clerk.test/acs/ent_9");
    expect(s.world.made.size).toBe(1);
  });

  it("says a plan problem or a deleted connection plainly", async () => {
    const s = await setUp();
    await proved(s);
    s.world.fail = { match: /POST \/enterprise_connections/, status: 402, times: 1 };
    const refused = await s.does(s.as.mutation(api.singleSignOn.connect, { ...s.c, provider: "okta" }));
    expect([refused.problem, refused.provider]).toEqual([expect.stringMatching(/isn't available right now/), null]);
    await s.does(s.as.mutation(api.singleSignOn.connect, { ...s.c, provider: "okta" }));
    s.world.made.clear();
    const gone = await s.does(s.as.mutation(api.singleSignOn.saveIdentity, { ...s.c, metadata: XML }));
    expect([gone.addresses, gone.proved, gone.problem]).toEqual([null, true, expect.stringMatching(/no longer has/)]);
  });
});

describe("kept true by itself", () => {
  it("moves the Owner's other way in when the company changes hands", async () => {
    const s = await setUp();
    const manager = await addMember(s.t, s.as, s.companyId, "manager", "manager");
    await s.t.run(async (ctx) => {
      const row = (await ctx.db.query("members").collect()).find((member) => member.userId === "manager")!;
      await ctx.db.patch(row._id, { email: "manager@brightside.com" });
    });
    await tested(s);
    await s.does(s.as.mutation(api.singleSignOn.turnOn, s.c));
    const memberId = await s.t.run(async (ctx) => (await ctx.db.query("members").collect()).find((member) => member.userId === "manager")!._id);
    await s.as.mutation(api.members.offerOwnership, { ...s.c, memberId });
    await manager.mutation(api.members.acceptOwnership, s.c);
    await finish(s.t);
    expect([...s.world.bypass]).toEqual(["manager"]);
  });

  it("warns the Owner a month and a week before the certificate ends, once each", async () => {
    const s = await setUp();
    s.world.certificateEndsAt = Date.now() + 40 * 86_400_000;
    await tested(s);
    await s.does(s.as.mutation(api.singleSignOn.turnOn, s.c));
    const told: number[] = [];
    for (let day = 0; day < 40; day += 1) {
      vi.setSystemTime(Date.now() + 86_400_000);
      if (await s.t.mutation(internal.singleSignOn.certificates, {})) told.push(day);
    }
    expect(told).toHaveLength(2);
    expect(told[1] - told[0]).toBe(23);
  });

  it("lets go of the domain when the company is deleted, trying again if the service is down", async () => {
    const s = await setUp();
    await tested(s);
    await s.does(s.as.mutation(api.singleSignOn.turnOn, s.c));
    s.world.fail = { match: /DELETE \/enterprise_connections/, status: 503, times: 2 };
    const { removeSignOnForDeletion } = await import("./singleSignOn");
    await s.t.run((ctx) => removeSignOnForDeletion(ctx as never, s.companyId));
    await finish(s.t);
    expect(s.world.made.size).toBe(0);
  });
});
