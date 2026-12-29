/**
 * @vitest-environment edge-runtime
 *
 * Two-way work between agents (docs/agents/collaboration.md), through the real chat, runtime, scheduler and schedule
 * engine, with the model and message delivery stood in for.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { capacityScene, collabEnv, HOUR, OWNER_ANSWERS, OWNER_ASKS, soon, world } from "../../tests/collabHarness";

let restore: () => void;
beforeEach(() => {
  restore = collabEnv();
});
afterEach(() => restore());

describe("Sales and Dispatch: a recurring visit", () => {
  it("answers the owner once, after one question, from the eight real dates", async () => {
    const s = await world();
    const maya = await s.cleaner("Maya");
    const devon = await s.cleaner("Devon");
    await s.away(devon, ["2027-03-19", "2027-04-09"]);
    void maya;
    capacityScene(s);

    const { threadId } = await s.chat(OWNER_ASKS);
    await soon(s.t);

    // Dispatch lacked the crew size, Sales found no record of it, and the owner is asked once, in the chat.
    const [request] = await s.requests();
    expect(request).toMatchObject({ from: "sales", to: "dispatch", mode: "consult", state: "needs_information", revision: 1, rounds: 1 });
    expect(request.holder).toMatchObject({ kind: "person", memberId: s.owner._id });
    expect(request.missing?.question).toBe("Does this clean need one cleaner or two?");
    expect(request.restrictions).toEqual(["no_contact", "no_booking"]);
    const waiting = await s.thread(threadId);
    expect(waiting.messages.filter((row) => row.role === "user")).toHaveLength(1);
    // Nobody pretends to be finished: every Sales run so far is waiting.
    expect((await s.runs()).filter((run) => run.agent === "sales").map((run) => run.status)).toEqual(["waiting_reply", "waiting_reply"]);

    await s.chat(OWNER_ANSWERS, "sales", threadId);
    await soon(s.t);

    const answers = await s.answers(threadId);
    expect(answers.at(-1)).toBe("Thursday at 9 AM is the stronger option. A crew of 2 is free on 8 of 8 Thursdays and 6 of 8 Fridays. No slots have been reserved. Would you like a draft proposal?");
    const [conversation] = await s.conversations();
    expect(conversation).toMatchObject({ status: "resolved", audience: "member", memberId: s.owner._id });
    expect((await s.requests())[0]).toMatchObject({ state: "resolved", holder: { kind: "nobody" } });
    // Nothing was sent, held or booked.
    expect(await s.outbound()).toEqual([]);
    for (const table of ["jobs", "bookings", "bookingHolds", "capacityHolds", "assignments"] as const) expect(await s.table(table), table).toEqual([]);
    void HOUR;
  }, 60_000);
});
