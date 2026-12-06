/**
 * The documentation's backend (docs/docs-hub/00-architecture.md): what anyone may read about publication, the
 * public site's counts, and staff's publish, withdraw and retire.
 *
 * @vitest-environment edge-runtime
 */
import { afterEach, beforeEach, describe, expect, test } from "vitest";

import { company, person, refusal, start, type T } from "../tests/harness";
import { api } from "./_generated/api";
import { cleanQuery } from "./docs";
import { resolvePublished } from "./lib/docs/catalog";
import type { State } from "./lib/tutorials/catalog";

const SECRET = "test-form-secret";

async function staffAs(t: T, role: "support" | "reviewer", name: string) {
  const who = { subject: `staff-${role}`, email: `${role}@selestial.test` };
  await t.run((ctx) => ctx.db.insert("staff", { userId: who.subject, email: who.email, name, role, status: "active", addedAt: Date.now(), addedBy: "console" }));
  return t.withIdentity(person(who.subject, { email: who.email, name }));
}

async function published(t: T) {
  const result = await t.query(api.docs.publication, {});
  const states = new Map<string, State>(result.states.map((row) => [row.id, row.state]));
  return resolvePublished({ states, contents: new Map(), now: Date.now() }).map((page) => page.id);
}

describe("documentation", () => {
  beforeEach(() => {
    process.env.PUBLIC_FORM_SECRET = SECRET;
  });
  afterEach(() => {
    delete process.env.PUBLIC_FORM_SECRET;
  });

  test("anyone may read publication, which carries no staff names and no company data", async () => {
    const t = start();
    await company(t, "owner-docs", "Private Cleaning Co");
    const support = await staffAs(t, "support", "Sam Staffer");
    await support.mutation(api.docs.setState, { id: "docs-agent-sales", state: "needs_update" });
    const result = await t.query(api.docs.publication, {});
    expect(result.states).toEqual([{ id: "docs-agent-sales", state: "needs_update" }]);
    const text = JSON.stringify(result);
    expect(text).not.toContain("Sam Staffer");
    expect(text).not.toContain("support@selestial.test");
    expect(text).not.toContain("Private Cleaning Co");
  });

  test("withdrawing, retiring and publishing again change what is published", async () => {
    const t = start();
    const support = await staffAs(t, "support", "Sam Staffer");
    expect(await published(t)).toContain("docs-agent-dispatch");
    await support.mutation(api.docs.setState, { id: "docs-agent-dispatch", state: "needs_update" });
    expect(await published(t)).not.toContain("docs-agent-dispatch");
    await support.mutation(api.docs.setState, { id: "docs-agent-dispatch", state: "retired" });
    expect(await published(t)).not.toContain("docs-agent-dispatch");
    await support.mutation(api.docs.setState, { id: "docs-agent-dispatch", state: "published" });
    expect(await published(t)).toContain("docs-agent-dispatch");
  });

  test("help and setup guides are changed only in the Tutorials console; strangers and reviewers change nothing", async () => {
    const t = start();
    const support = await staffAs(t, "support", "Sam Staffer");
    expect(await refusal(support.mutation(api.docs.setState, { id: "setup-company", state: "retired" }))).toMatch(/Tutorials console/);
    expect(await refusal(support.mutation(api.docs.setState, { id: "not-a-page", state: "retired" }))).toMatch(/isn't in the documentation/);
    const reviewer = await staffAs(t, "reviewer", "Rae Reviewer");
    await expect(reviewer.mutation(api.docs.setState, { id: "docs-agent-sales", state: "retired" })).rejects.toThrow();
    const { as: owner } = await company(t, "owner-docs", "Alpha Cleaning");
    await expect(owner.mutation(api.docs.setState, { id: "docs-agent-sales", state: "retired" })).rejects.toThrow();
    await expect(owner.query(api.docs.staffOverview, {})).rejects.toThrow();
    expect(await published(t)).toContain("docs-agent-sales");
  });

  test("counts need the server's secret, name a real page, and are limited per reader", async () => {
    const t = start();
    await expect(t.mutation(api.docs.signal, { secret: "wrong", kind: "helpful", subject: "docs-agent-sales", visitorKey: "v1" })).rejects.toThrow();
    expect(await t.mutation(api.docs.signal, { secret: SECRET, kind: "helpful", subject: "not-a-page", visitorKey: "v1" })).toEqual({ ok: false, reason: "invalid" });
    expect(await t.mutation(api.docs.signal, { secret: SECRET, kind: "helpful", subject: "docs-agent-sales", visitorKey: "v1" })).toEqual({ ok: true });
    expect(await t.mutation(api.docs.signal, { secret: SECRET, kind: "helpful", subject: "docs-agent-sales", visitorKey: "v1" })).toEqual({ ok: true });
    const rows = await t.run((ctx) => ctx.db.query("docSignals").collect());
    expect(rows).toEqual([expect.objectContaining({ kind: "helpful", subject: "docs-agent-sales", count: 2 })]);
    let last: unknown = null;
    for (let i = 0; i < 125; i += 1) last = await t.mutation(api.docs.signal, { secret: SECRET, kind: "open_in_app", subject: "docs-agent-sales", visitorKey: "flood" });
    expect(last).toEqual({ ok: false, reason: "limited" });
  });

  test("a search with no results is stored without addresses, keys or numbers", async () => {
    const t = start();
    await t.mutation(api.docs.signal, { secret: SECRET, kind: "search_no_results", subject: "Refund jane@example.com 555-0100 sk_test_abc123def456 https://x.example/a", visitorKey: "v1" });
    const rows = await t.run((ctx) => ctx.db.query("docSignals").collect());
    expect(rows.map((row) => row.subject)).toEqual(["refund"]);
    expect(cleanQuery("12345")).toBeNull();
    expect(cleanQuery("How do I pause Dispatch?")).toBe("how do i pause dispatch");
    expect(cleanQuery("x".repeat(200))).toBeNull();
    expect(cleanQuery("how do i ".repeat(20))!.length).toBeLessThanOrEqual(60);
  });

  test("staff see each page's counts and the coverage register", async () => {
    const t = start();
    const support = await staffAs(t, "support", "Sam Staffer");
    await t.mutation(api.docs.signal, { secret: SECRET, kind: "not_helpful", subject: "dev-import-formats", visitorKey: "v1" });
    const overview = await support.query(api.docs.staffOverview, {});
    expect(overview.pages.find((page) => page.id === "dev-import-formats")).toEqual(expect.objectContaining({ notHelpful: 1, managedIn: "docs" }));
    expect(overview.pages.find((page) => page.id === "setup-company")).toEqual(expect.objectContaining({ managedIn: "tutorials" }));
    expect(overview.coverage.length).toBeGreaterThan(20);
  });
});
