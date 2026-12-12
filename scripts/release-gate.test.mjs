import { describe, expect, it } from "vitest";

import { decide, DEFAULT_REQUIRED_CHECKS, gateSettings, MANDATORY_CHECKS, waitForChecks } from "./release-gate.mjs";

const SHA = "03fb6f935d98350b0ddf5af63f30c329b8146031";
const run = (name, status, conclusion, started = "2026-12-06T14:00:00Z", id = 1) => ({ name, status, conclusion, started_at: started, id });
const allPassed = () => DEFAULT_REQUIRED_CHECKS.map((name) => run(name, "completed", "success"));
const settings = (extra = {}) => ({ ...gateSettings({ VERCEL_GIT_COMMIT_SHA: SHA, VERCEL_GIT_REPO_OWNER: "o", VERCEL_GIT_REPO_SLUG: "r" }), ...extra });

function github(sequence) {
  const calls = [];
  let i = 0;
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    const next = sequence[Math.min(i++, sequence.length - 1)];
    if (typeof next === "number") return new Response("{}", { status: next });
    return new Response(JSON.stringify({ check_runs: next }), { status: 200 });
  };
  return { fetchImpl, calls };
}

function clock() {
  let t = 0;
  return { now: () => t, sleep: async (ms) => void (t += ms) };
}

describe("release gate: deciding from a commit's check runs", () => {
  it("passes only when every required check succeeded", () => {
    expect(decide(allPassed()).verdict).toBe("pass");
  });

  it("waits for a required check that has not started or not finished", () => {
    const runs = allPassed().slice(1);
    expect(decide(runs)).toMatchObject({ verdict: "wait", waiting: [`${DEFAULT_REQUIRED_CHECKS[0]} (not started)`] });
    expect(decide([...runs, run(DEFAULT_REQUIRED_CHECKS[0], "in_progress", null)]).verdict).toBe("wait");
  });

  it("stops on a failed, cancelled, timed-out, skipped or neutral required check", () => {
    for (const conclusion of ["failure", "cancelled", "timed_out", "skipped", "neutral", "action_required"]) {
      const runs = allPassed();
      runs[1] = run(runs[1].name, "completed", conclusion);
      expect(decide(runs).verdict, conclusion).toBe("fail");
    }
  });

  it("lets the newest attempt of a re-run decide, either way", () => {
    const name = DEFAULT_REQUIRED_CHECKS[0];
    const rest = allPassed().slice(1);
    expect(decide([...rest, run(name, "completed", "failure", "2026-12-06T14:00:00Z", 1), run(name, "completed", "success", "2026-12-06T14:10:00Z", 2)]).verdict).toBe("pass");
    expect(decide([...rest, run(name, "completed", "success", "2026-12-06T14:00:00Z", 1), run(name, "completed", "failure", "2026-12-06T14:10:00Z", 2)]).verdict).toBe("fail");
  });

  it("ignores checks that are not required (a preview comment app cannot pass the gate)", () => {
    expect(decide([run("Vercel Preview Comments", "completed", "success")]).verdict).toBe("wait");
  });
});

describe("release gate: settings", () => {
  it("refuses to run without the commit or the repository", () => {
    expect(gateSettings({}).error).toMatch(/VERCEL_GIT_COMMIT_SHA/);
    expect(gateSettings({ VERCEL_GIT_COMMIT_SHA: SHA }).error).toMatch(/VERCEL_GIT_REPO_OWNER/);
  });

  it("reads the required checks and caps the wait under Vercel's build limit", () => {
    const s = gateSettings({ VERCEL_GIT_COMMIT_SHA: SHA, VERCEL_GIT_REPO_OWNER: "o", VERCEL_GIT_REPO_SLUG: "r", RELEASE_GATE_CHECKS: "A, B", RELEASE_GATE_TIMEOUT_MINUTES: "500" });
    expect(s.required).toEqual([...MANDATORY_CHECKS, "A", "B"]);
    expect(s.timeoutMs).toBe(40 * 60_000);
  });
});

describe("release gate: the authenticated backend journeys", () => {
  const JOURNEYS = "Backend journeys (real sign-in, throwaway backend)";

  it("are required by default, beside the other CI jobs", () => {
    expect(DEFAULT_REQUIRED_CHECKS).toEqual(expect.arrayContaining([JOURNEYS, "Lint, types, tests", "Build (deploys nothing) and smoke", "Interactions in a browser"]));
    expect(MANDATORY_CHECKS).toContain(JOURNEYS);
  });

  it("cannot be dropped by RELEASE_GATE_CHECKS: an override adds checks, the mandatory ones stay", () => {
    const s = gateSettings({ VERCEL_GIT_COMMIT_SHA: SHA, VERCEL_GIT_REPO_OWNER: "o", VERCEL_GIT_REPO_SLUG: "r", RELEASE_GATE_CHECKS: "Lint, types, tests" });
    expect(s.required).toEqual(expect.arrayContaining([...MANDATORY_CHECKS, "Lint, types, tests"]));
  });

  it("stop the release when the journeys job failed (for example, no development key) or has not run", () => {
    const runs = allPassed().filter((row) => row.name !== JOURNEYS);
    expect(decide(runs).verdict).toBe("wait");
    expect(decide([...runs, run(JOURNEYS, "completed", "failure")])).toMatchObject({ verdict: "fail", failed: [`${JOURNEYS} (failure)`] });
    expect(decide([...runs, run(JOURNEYS, "completed", "skipped")]).verdict).toBe("fail");
  });
});

describe("release gate: waiting on GitHub", () => {
  it("goes on once the checks pass, sending the token when there is one", async () => {
    const { fetchImpl, calls } = github([[], allPassed()]);
    const c = clock();
    const result = await waitForChecks(settings({ token: "t" }), { fetchImpl, ...c, log: () => {} });
    expect(result).toEqual({ ok: true });
    expect(calls[0].url).toContain(`/repos/o/r/commits/${SHA}/check-runs`);
    expect(calls[0].init.headers.authorization).toBe("Bearer t");
  });

  it("stops at once when a required check fails", async () => {
    const runs = allPassed();
    runs[0] = run(runs[0].name, "completed", "failure");
    const result = await waitForChecks(settings(), { fetchImpl: github([runs]).fetchImpl, ...clock(), log: () => {} });
    expect(result.ok).toBe(false);
    expect(result.reason).toMatch(/did not pass/);
  });

  it("fails closed when GitHub keeps refusing or the checks never finish", async () => {
    const limited = await waitForChecks(settings({ timeoutMs: 60_000 }), { fetchImpl: github([403]).fetchImpl, ...clock(), log: () => {} });
    expect(limited).toMatchObject({ ok: false });
    expect(limited.reason).toMatch(/timed out.*rate limited/);
    const stuck = await waitForChecks(settings({ timeoutMs: 60_000 }), { fetchImpl: github([[run(DEFAULT_REQUIRED_CHECKS[0], "queued", null)]]).fetchImpl, ...clock(), log: () => {} });
    expect(stuck).toMatchObject({ ok: false });
  });

  it("refuses to run with missing settings", async () => {
    expect(await waitForChecks({ error: "no commit" }, { fetchImpl: github([]).fetchImpl, log: () => {} })).toEqual({ ok: false, reason: "no commit" });
  });

  it("honours a bypass only for the exact commit it names", async () => {
    const logs = [];
    expect(await waitForChecks(settings({ bypass: SHA }), { fetchImpl: github([403]).fetchImpl, ...clock(), log: (line) => logs.push(line) })).toEqual({ ok: true, bypassed: true });
    expect(logs[0]).toMatch(/BYPASSED/);
    const other = await waitForChecks(settings({ bypass: "a".repeat(40), timeoutMs: 20_000 }), { fetchImpl: github([[]]).fetchImpl, ...clock(), log: () => {} });
    expect(other.ok).toBe(false);
  });
});
