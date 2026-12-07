/**
 * Company Chat's list of Care's open requests (convex/lib/chat/careTools.ts): what Care's Requests page
 * shows, waiting-on-you first when asked, and an honest note when nothing is open. Every client and text
 * here is made up.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { careSetup } from "../tests/careHarness";
import { dispatchTestEnv } from "../tests/dispatchHarness";
import type { Id } from "./_generated/dataModel";
import { CARE_TOOLS } from "./lib/chat/careTools";

type Setup = Awaited<ReturnType<typeof careSetup>>;

function run(s: Setup, args: Record<string, unknown>) {
  const tool = CARE_TOOLS.find((row) => row.name === "list_care_requests")!;
  return s.t.run(async (ctx) => {
    const company = (await ctx.db.get(s.companyId))!;
    const member = (await ctx.db.query("members").collect()).find((row) => row.companyId === s.companyId && row.role === "owner")!;
    return tool.run({ ...ctx, company, member, role: "owner", conversationId: "c" as never, runId: "r" as never, idempotencyKey: "k" }, args);
  });
}

type Row = { requestId: Id<"careRequests">; client: string; status: string };
const rowsOf = (outcome: unknown) => (outcome as { data: { requests: Row[] } }).data.requests;

describe("Company Chat: list_care_requests", () => {
  let undo: () => void;
  beforeEach(() => {
    undo = dispatchTestEnv();
  });
  afterEach(() => undo());

  it("lists open requests in the Requests page's words, and narrows to those waiting on a person", async () => {
    const s = await careSetup();
    const empty = await run(s, {});
    expect(empty).toMatchObject({ status: "done", data: { requests: [], note: expect.stringContaining("No open request") } });

    await s.text("When are you coming?");
    const [request] = await s.requests();
    const all = await run(s, {});
    expect(all).toMatchObject({ status: "done", link: { href: "/app/agents/customer-care/requests" } });
    const rows = rowsOf(all);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ requestId: request._id, client: expect.any(String), status: expect.any(String) });

    await s.t.run(async (ctx) => ctx.db.patch(request._id, { status: "waiting_owner" }));
    const mine = await run(s, { waitingOnYou: true });
    expect(rowsOf(mine)).toHaveLength(1);
    expect(rowsOf(mine)[0].status).toBe("Waiting for you");
    await s.t.run(async (ctx) => ctx.db.patch(request._id, { status: "in_progress" }));
    expect(rowsOf(await run(s, { waitingOnYou: true }))).toEqual([]);
  });
});
