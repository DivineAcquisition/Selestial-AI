/** The key that opens an Owner's live chat (docs/support/01-live-chat.md): theirs alone, and never staff's. */
import { afterEach, beforeEach, describe, expect, test } from "vitest";

import { api } from "./_generated/api";
import { addMember, company, refusal, start, TEST_LINK_SECRET } from "../tests/harness";

describe("live chat identity", () => {
  const before = process.env.ACTION_LINK_SECRET;
  beforeEach(() => {
    process.env.ACTION_LINK_SECRET = TEST_LINK_SECRET;
  });
  afterEach(() => {
    if (before === undefined) delete process.env.ACTION_LINK_SECRET;
    else process.env.ACTION_LINK_SECRET = before;
  });

  test("an Owner gets the same key every time, and another company's Owner gets another", async () => {
    const t = start();
    const a = await company(t, "owner-a", "Brightway");
    const b = await company(t, "owner-b", "Juniper");
    const first = await a.as.query(api.liveChat.identity, { companyId: a.companyId });
    const again = await a.as.query(api.liveChat.identity, { companyId: a.companyId });
    const other = await b.as.query(api.liveChat.identity, { companyId: b.companyId });
    expect(first).toMatchObject({ company: "Brightway" });
    expect(first!.key).toMatch(/^[0-9a-f]{64}$/);
    expect(again!.key).toBe(first!.key);
    expect(other!.key).not.toBe(first!.key);
  });

  test("one Owner of two companies has two keys", async () => {
    const t = start();
    const one = await company(t, "owner-two", "First Co");
    const two = await company(t, "owner-two", "Second Co");
    const keys = await Promise.all([one, two].map((row) => row.as.query(api.liveChat.identity, { companyId: row.companyId })));
    expect(keys[0]!.key).not.toBe(keys[1]!.key);
  });

  test("Managers, Office and other companies are refused", async () => {
    const t = start();
    const a = await company(t, "owner-a", "Brightway");
    const b = await company(t, "owner-b", "Juniper");
    const manager = await addMember(t, a.as, a.companyId, "manager-a", "manager");
    const office = await addMember(t, a.as, a.companyId, "office-a", "office");
    for (const as of [manager, office]) expect(await refusal((as as unknown as typeof a.as).query(api.liveChat.identity, { companyId: a.companyId }))).toBeTruthy();
    expect(await refusal(b.as.query(api.liveChat.identity, { companyId: a.companyId }))).toBeTruthy();
  });

  test("with no secret there is no key, rather than a guessable one", async () => {
    const t = start();
    const a = await company(t, "owner-a", "Brightway");
    delete process.env.ACTION_LINK_SECRET;
    expect(await a.as.query(api.liveChat.identity, { companyId: a.companyId })).toBeNull();
  });
});
