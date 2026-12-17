/** @vitest-environment edge-runtime */
/**
 * Internal roles on the demo and the sandbox (lib/presenter/roles.ts, convex/internalAccess.ts): who gets in, what
 * each role may do, and that none of it exists on production.
 */
import { describe, expect, it } from "vitest";

import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { person, refusal, start, TERMS, type T } from "../tests/harness";
import { demoBackendForEachTest, outsider, presenter, resetAs, settle } from "../tests/presenterHarness";

demoBackendForEachTest();

const editor = person("editor");
const developer = person("developer");
const seller = person("seller");

async function invite(t: T, who: { email: string }, role: "founder" | "developer" | "editor" | "presenter"): Promise<Id<"internalAccess">> {
  return (await t.withIdentity(presenter).mutation(api.internalAccess.invite, { email: who.email, role })).accessId;
}

describe("Demo Access on the demo", () => {
  it("lets a bootstrap Founder invite an editor, who then gets in with the editor's abilities only", async () => {
    const t = start();
    expect(await refusal(t.withIdentity(editor).query(api.presenter.session, {}))).toBe("Not found.");
    const accessId = await invite(t, editor, "editor");
    const me = await t.withIdentity(editor).query(api.internalAccess.me, {});
    expect(me).toMatchObject({ kind: "demo", role: "editor", bootstrap: false });
    expect(me.capabilities).toEqual(expect.arrayContaining(["present", "reset_own", "record", "simulate"]));
    expect(me.capabilities).not.toContain("manage_access");
    expect(await t.withIdentity(editor).query(api.presenter.status, {})).toMatchObject({ presenter: true, role: "editor" });
    // First use marks them active, once.
    await t.withIdentity(editor).mutation(api.internalAccess.touch, {});
    const listed = await t.withIdentity(presenter).query(api.internalAccess.list, {});
    expect(listed.people.find((row) => row.id === accessId)).toMatchObject({ status: "active", role: "editor" });
    // No access management, no audit, no staff console for an editor.
    expect(await refusal(t.withIdentity(editor).mutation(api.internalAccess.invite, { email: "friend@example.com", role: "editor" }))).not.toBe("");
    expect(await refusal(t.withIdentity(editor).query(api.internalAccess.history, {}))).not.toBe("");
    const history = await t.withIdentity(presenter).query(api.internalAccess.history, {});
    expect(history.map((row) => row.action)).toEqual(expect.arrayContaining(["invited", "first_sign_in"]));
  });

  it("refuses roles that do not belong on the demo, and people who were never invited", async () => {
    const t = start();
    expect(await refusal(t.withIdentity(presenter).mutation(api.internalAccess.invite, { email: developer.email, role: "developer" }))).toContain("not a role on the demo");
    expect(await refusal(t.withIdentity(outsider).query(api.internalAccess.me, {}))).toBe("Not found.");
    // An invited address that is not confirmed is not enough.
    await invite(t, editor, "editor");
    expect(await refusal(t.withIdentity({ ...editor, emailVerified: false }).query(api.internalAccess.me, {}))).toBe("Not found.");
  });

  it("shuts a suspended or revoked person out of every function, and a restored one back in", async () => {
    const t = start();
    const accessId = await invite(t, editor, "editor");
    await t.withIdentity(presenter).mutation(api.internalAccess.setStatus, { accessId, status: "suspended" });
    expect(await refusal(t.withIdentity(editor).query(api.presenter.session, {}))).toBe("Not found.");
    expect(await refusal(t.withIdentity(editor).mutation(api.companies.create, { acceptTerms: TERMS, name: "Side project", timezone: "America/Chicago" }))).toBe("Not found.");
    await t.withIdentity(presenter).mutation(api.internalAccess.setStatus, { accessId, status: "restored" });
    expect(await t.withIdentity(editor).query(api.internalAccess.me, {})).toMatchObject({ role: "editor" });
    await t.withIdentity(presenter).mutation(api.internalAccess.setStatus, { accessId, status: "revoked" });
    expect(await refusal(t.withIdentity(editor).query(api.internalAccess.me, {}))).toBe("Not found.");
  });

  it("keeps each person's workspace their own, and lets a Founder close someone else's", async () => {
    const t = start();
    const accessId = await invite(t, seller, "presenter");
    await t.withIdentity(seller).mutation(api.internalAccess.touch, {});
    const theirs = await resetAs(t, seller);
    const mine = await resetAs(t, presenter);
    expect(theirs.companyId).not.toBe(mine.companyId);
    // Neither sees the other's company.
    expect((await t.withIdentity(seller).query(api.companies.mine, {})).map((row) => row.companyId)).toEqual([theirs.companyId]);
    expect(await refusal(t.withIdentity(seller).query(api.clients.directory, { companyId: mine.companyId, view: "all", paginationOpts: { numItems: 5, cursor: null } }))).toBe("Not found.");
    // A sales presenter may not close anyone else's workspace.
    expect(await refusal(t.withIdentity(seller).mutation(api.presenter.resetWorkspaceOf, { accessId }))).not.toBe("");
    const done = await t.withIdentity(presenter).mutation(api.presenter.resetWorkspaceOf, { accessId });
    expect(done).toEqual({ retired: 1 });
    await settle(t);
    await t.run(async (ctx) => {
      expect(await ctx.db.get(theirs.companyId)).toBeNull();
    });
    expect((await t.withIdentity(presenter).query(api.companies.mine, {})).map((row) => row.companyId)).toEqual([mine.companyId]);
  });

  it("does not let anyone change their own access", async () => {
    const t = start();
    const accessId = await invite(t, editor, "founder");
    expect(await refusal(t.withIdentity(editor).mutation(api.internalAccess.setStatus, { accessId, status: "suspended" }))).toContain("your own access");
  });
});

describe("outside the demo", () => {
  it("does not exist on production, whatever the settings say", async () => {
    const t = start();
    process.env.CONVEX_CLOUD_URL = "https://stoic-gazelle-731.convex.cloud";
    process.env.DEMO_DEPLOYMENT = "stoic-gazelle-731";
    expect(await refusal(t.withIdentity(presenter).query(api.internalAccess.me, {}))).toBe("Not found.");
    expect(await refusal(t.withIdentity(presenter).mutation(api.internalAccess.invite, { email: editor.email, role: "editor" }))).toBe("Not found.");
    // Production's people are unaffected: anyone may still make a company.
    await t.withIdentity(outsider).mutation(api.companies.create, { acceptTerms: TERMS, name: "Elm Cleaning", timezone: "America/Chicago" });
  });

  it("on the sandbox admits Founders and Developers only, and no presenter tools", async () => {
    const t = start();
    delete process.env.PRESENTER_DEMO;
    delete process.env.DEMO_DEPLOYMENT;
    Object.assign(process.env, { CONVEX_CLOUD_URL: "https://quiet-sandbox-456.convex.cloud", SANDBOX: "on", SANDBOX_DEPLOYMENT: "quiet-sandbox-456", SANDBOX_FOUNDERS: "presenter@example.com" });
    try {
      expect(await t.withIdentity(presenter).query(api.internalAccess.me, {})).toMatchObject({ kind: "sandbox", role: "founder", bootstrap: true });
      expect(await refusal(t.withIdentity(presenter).mutation(api.internalAccess.invite, { email: editor.email, role: "editor" }))).toContain("not a role on the sandbox");
      await t.withIdentity(presenter).mutation(api.internalAccess.invite, { email: developer.email, role: "developer" });
      expect(await t.withIdentity(developer).query(api.internalAccess.me, {})).toMatchObject({ kind: "sandbox", role: "developer" });
      // The product works for them like any non-production backend.
      await t.withIdentity(developer).mutation(api.companies.create, { acceptTerms: TERMS, name: "Test Cleaning", timezone: "America/Chicago" });
      // Strangers are refused everywhere, and the presenter demo's functions do not exist here.
      expect(await refusal(t.withIdentity(outsider).mutation(api.companies.create, { acceptTerms: TERMS, name: "Sneaky", timezone: "America/Chicago" }))).toBe("Not found.");
      expect(await refusal(t.withIdentity(presenter).query(api.presenter.session, {}))).toBe("Not found.");
    } finally {
      for (const key of ["SANDBOX", "SANDBOX_DEPLOYMENT", "SANDBOX_FOUNDERS"]) delete process.env[key];
    }
  });

  it("closes a backend with both demo and sandbox settings to everyone", async () => {
    const t = start();
    Object.assign(process.env, { SANDBOX: "on", SANDBOX_DEPLOYMENT: "juniper-demo-123" });
    try {
      expect(await refusal(t.withIdentity(presenter).mutation(api.companies.create, { acceptTerms: TERMS, name: "Juniper", timezone: "America/Chicago" }))).toContain("not configured safely");
      expect(await t.withIdentity(presenter).query(api.presenter.status, {})).toMatchObject({ state: "unsafe", reason: expect.stringContaining("Both demo and sandbox") });
    } finally {
      for (const key of ["SANDBOX", "SANDBOX_DEPLOYMENT"]) delete process.env[key];
    }
  });
});
