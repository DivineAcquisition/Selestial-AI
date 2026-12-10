/**
 * @vitest-environment edge-runtime
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, NOW, start } from "../../tests/harness";
import { billing } from "../../tests/setupBilling";
import { api, internal } from "../_generated/api";
import { summarize, type Facts } from "./readiness";

/** A Recruiter that has everything: the base every rule test changes one thing in. */
const base = (over: Partial<Facts> = {}): Facts => ({
  agent: "recruiter",
  name: "Recruiter",
  plan: "included",
  planLabel: "Included",
  setup: { done: true, words: "Hiring setup is finished.", href: "/app/agents/recruiter/hiring-setup" },
  connections: [
    { key: "form", ok: true, okWords: "Your application link is ready to share.", missingWords: "Publish your application form to get a link to share.", href: "/f", blocks: false },
    { key: "inbox", ok: true, okWords: "Recruiter reads your hiring inbox for new applications.", missingWords: "Connect your hiring inbox to find existing applications.", href: "/i", blocks: false },
  ],
  actions: [{ label: "Reply to applicants", level: "execute_and_report", outsider: true }],
  runtime: { offered: true, enabled: true },
  credits: { kind: "balance", remaining: 120, free: false },
  allowance: { used: 40, cap: 40 },
  ownerPaused: false,
  companyStopped: false,
  selestialPaused: false,
  dailyCapReached: false,
  ...over,
});

describe("readiness rules", () => {
  it("is ready when every check passes", () => {
    const out = summarize(base());
    expect(out.status).toBe("ready");
    expect(out.headline).toBe("Recruiter is ready to work.");
    expect(out.blockers).toEqual([]);
    expect(out.canNow).toContain("Your application link is ready to share.");
  });

  it("names a missing hiring inbox as a limitation, not a stop", () => {
    const out = summarize(base({ connections: base().connections.map((row) => (row.key === "inbox" ? { ...row, ok: false } : row)) }));
    expect(out.status).toBe("limited");
    expect(out.blockers).toContain("Connect your hiring inbox to find existing applications.");
    expect(out.canNow).toContain("Your application link is ready to share.");
  });

  it("says Recruiter is ready but asks first when outside actions are on Propose", () => {
    const out = summarize(base({ actions: [{ label: "Reply to applicants", level: "propose", outsider: true }] }));
    expect(out.status).toBe("limited");
    expect(out.headline).toBe("Recruiter is ready; it asks you before anything reaches people.");
    expect(out.canNow.some((line) => line.includes("ask you before"))).toBe(true);
  });

  it("treats every action off as a setup step, not as ready", () => {
    const out = summarize(base({ actions: [{ label: "Reply to applicants", level: "off", outsider: true }] }));
    expect(out.status).toBe("needs_setup");
    expect(out.blockers[0]).toMatch(/switched off/);
  });

  it("shows the runtime switch as a limitation with a way to turn it on", () => {
    const out = summarize(base({ runtime: { offered: true, enabled: false } }));
    expect(out.status).toBe("limited");
    expect(out.checks.find((row) => row.key === "runtime")).toMatchObject({ state: "limited", action: { label: "Turn on" } });
  });

  it("keeps free setup work available when credits are out, and blocks once both are gone", () => {
    const freeLeft = summarize(base({ credits: { kind: "balance", remaining: 0, free: false }, allowance: { used: 10, cap: 40 } }));
    expect(freeLeft.status).toBe("limited");
    expect(freeLeft.canNow).toContain("Prepare its first setup work for free (30 of 40 left).");
    const none = summarize(base({ credits: { kind: "balance", remaining: 0, free: true } }));
    expect(none.status).toBe("needs_setup");
    expect(none.blockers[0]).toMatch(/Recruiter Free's credits are used up/);
  });

  it("separates the Owner's pause from Selestial's", () => {
    expect(summarize(base({ ownerPaused: true }))).toMatchObject({ status: "paused", headline: "You paused Recruiter. It takes no steps until you resume it." });
    expect(summarize(base({ selestialPaused: true })).checks.find((row) => row.key === "selestial_pause")).toMatchObject({ state: "blocked" });
    expect(summarize(base({ dailyCapReached: true })).headline).toMatch(/Today's limit/);
  });

  it("does not offer work for an agent the plan leaves out", () => {
    const out = summarize(base({ plan: "upgrade", planLabel: "Available with Operate" }));
    expect(out.status).toBe("not_included");
    expect(out.canNow).toEqual([]);
    expect(summarize(base({ plan: "not_released" })).status).toBe("not_released");
  });

  it("says unknown, not ok, when billing cannot answer", () => {
    const out = summarize(base({ credits: { kind: "not_connected" } }));
    expect(out.checks.find((row) => row.key === "credits")?.state).toBe("unknown");
    expect(out.status).toBe("limited");
  });
});

describe("readiness from the record", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it("reads a Recruiter-only company: Recruiter is included, Dispatch is not", async () => {
    const t = start();
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    billing.seed(companyId, { plan: "recruiter" });
    await t.action(internal.billing.syncCompany, { companyId });
    const all = await as.query(api.agentReadiness.all, { companyId });
    const recruiter = all.find((row) => row.agent === "recruiter")!;
    const dispatch = all.find((row) => row.agent === "dispatch")!;
    expect(recruiter.status).not.toBe("not_included");
    expect(recruiter.checks.find((row) => row.key === "connections")?.words).toMatch(/Publish your application form|Connect your hiring inbox/);
    // The runtime is off until onboarding or the Owner turns it on: named, never hidden.
    expect(recruiter.checks.find((row) => row.key === "runtime")).toMatchObject({ state: "limited" });
    expect(dispatch.status).toBe("not_included");
  });

  it("is refused to Office and to another company's members", async () => {
    const t = start();
    const { companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const other = await company(t, "owner-b", "Beta Cleaning");
    await expect(other.as.query(api.agentReadiness.forAgent, { companyId, agent: "recruiter" })).rejects.toThrow();
  });
});
