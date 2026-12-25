/** @vitest-environment edge-runtime */
/**
 * Content Studio › Outbox › Reply as: the presenter texts the demo company as one of its fictional people, through
 * the same door a real text uses, and only as a person of their own current demo company.
 */
import { describe, expect, it } from "vitest";

import { api } from "./_generated/api";
import { refusal, start } from "../tests/harness";
import { outsider, presenter, resetAs, secondPresenter, settle, demoBackendForEachTest } from "../tests/presenterHarness";
import { CLEANERS, CLIENTS } from "./lib/presenter/dataset";
import { SCENES, STORIES } from "./lib/presenter/scenes";
import { SCENARIO_LIST } from "./lib/presenter/scenarios";

demoBackendForEachTest();

describe("Reply as", () => {
  it("lists the run's own clients and cleaners, and a reply arrives in the product as a real text would", async () => {
    const t = start();
    const { companyId } = await resetAs(t);
    const as = t.withIdentity(presenter);
    const people = await as.query(api.presenter.participants, {});
    const client = CLIENTS[0];
    expect(people).toEqual(expect.arrayContaining([expect.objectContaining({ kind: "customer", name: client.name }), expect.objectContaining({ kind: "cleaner", name: CLEANERS[0].name })]));

    const said = await as.action(api.presenter.simulateReply, { phone: client.phone, body: "Hi, could my next visit move to Friday afternoon?" });
    expect(said.words).toContain(client.name);
    await settle(t);

    const { inbound, threadHasIt } = await t.run(async (ctx) => {
      const outbox = await ctx.db.query("presenterOutbox").collect();
      const received = await ctx.db.query("smsInbound").collect();
      return {
        inbound: outbox.filter((row) => row.companyId === companyId && row.direction === "inbound" && row.body.includes("Friday afternoon")),
        threadHasIt: received.some((row) => row.companyId === companyId && row.body.includes("Friday afternoon")),
      };
    });
    expect(inbound).toHaveLength(1);
    expect(inbound[0].name).toBe(client.name);
    expect(inbound[0].scenario).toBeUndefined();
    // The product took it in through the texting webhook: it is in the company's own conversation records.
    expect(threadHasIt).toBe(true);
  });

  it("refuses a number that is not one of this demo company's people, and another presenter's people", async () => {
    const t = start();
    await resetAs(t);
    await resetAs(t, secondPresenter);
    const as = t.withIdentity(presenter);
    expect(await refusal(as.action(api.presenter.simulateReply, { phone: "+1 415 555 0000", body: "Hello" }))).toContain("not one of this demo company's people");
    expect(await refusal(as.action(api.presenter.simulateReply, { phone: CLIENTS[0].phone, body: "   " }))).toContain("Write the message");
    expect(await refusal(t.withIdentity(outsider).action(api.presenter.simulateReply, { phone: CLIENTS[0].phone, body: "Hi" }))).toBeTruthy();
  });
});

describe("the scene library", () => {
  it("gives every scenario a scene card, and stories chain only scenes that exist", async () => {
    for (const scenario of SCENARIO_LIST) expect(SCENES[scenario.id]).toBeDefined();
    for (const story of STORIES) for (const id of story.chain) expect(SCENES[id]).toBeDefined();
    const t = start();
    await resetAs(t);
    const session = await t.withIdentity(presenter).query(api.presenter.session, {});
    expect(session.scenarios.every((row) => row.scene.minutes > 0)).toBe(true);
    // A story is offered exactly when it chains scenes that exist; one with none says "Not available".
    expect(session.stories.every((row) => row.available === row.chain.length > 0)).toBe(true);
  });
});
