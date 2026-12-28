/** @vitest-environment edge-runtime */
/**
 * With PRESENTER_SNAPSHOT_DIR set, builds a demo run on the test backend, plays the scenarios a little, and writes
 * what the presenter console's queries answered, so tests/presenter/shots.mjs can render the real console from
 * it for screenshots. Without the variable it only checks the answers are there.
 */
import { writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { api } from "./_generated/api";
import { start } from "../tests/harness";
import { presenter, resetAs, settle, demoBackendForEachTest } from "../tests/presenterHarness";

demoBackendForEachTest();

describe("the presenter console's answers", () => {
  it("are recorded from a real run", async () => {
    const t = start();
    await resetAs(t);
    // `settle` runs the clock to the last thing scheduled. A grouped email waits hours (lib/notify/paced.ts), which would
    // carry the clock past the offers a presenter answers within minutes, so nobody here is emailed about agents' work.
    await t.run(async (ctx) => {
      for (const member of await ctx.db.query("members").collect()) await ctx.db.insert("notificationPreferences", { companyId: member.companyId, memberId: member._id, email: (["approvals", "activity"] as const).map((category) => ({ category, on: false, at: 0, via: "settings" as const })), updatedAt: 0 });
    });
    const as = t.withIdentity(presenter);
    const session = await as.query(api.presenter.session, {});
    for (const scenario of session.scenarios) {
      await as.action(api.presenter.startScenario, { scenario: scenario.id });
      await settle(t);
      await as.action(api.presenter.advance, { scenario: scenario.id });
      await settle(t);
    }
    // Dispatch a little further: the cleaner has accepted and then dropped out.
    for (let i = 0; i < 2; i += 1) {
      await as.action(api.presenter.advance, { scenario: "dispatch" });
      await settle(t);
    }
    const answers = {
      "presenter:status": await as.query(api.presenter.status, {}),
      "presenter:session": await as.query(api.presenter.session, {}),
      "presenter:outbox": await as.query(api.presenter.outbox, { limit: 60 }),
      "presenter:readiness": await as.query(api.presenter.readiness, {}),
    };
    expect(answers["presenter:session"].run?.status).toBe("ready");
    const dir = process.env.PRESENTER_SNAPSHOT_DIR;
    if (dir) writeFileSync(`${dir}/presenter.json`, JSON.stringify(answers, null, 2));
  });
});
