/**
 * Which of the Owner's three Playbook timings each kind of reminder follows. The Playbook shows three
 * editable sequences; each must drive real reminders.
 */
import { describe, expect, it } from "vitest";

import type { Doc } from "../../_generated/dataModel";
import { sequenceHours } from "./agentFollowUps";
import { questionMessage, quoteReminder } from "./words";

const company = { sales: { followUp: { missingInfoHours: [5, 10], quoteHours: [20, 40], bookingHours: [30, 90, 200] } } } as unknown as Doc<"companies">;

describe("Sales reminder timing", () => {
  it("asks for missing details on the missing-details timing", () => {
    expect(sequenceHours(company, "missing_info")).toEqual([5, 10]);
  });

  it("follows up a sent quote on the quote timing", () => {
    expect(sequenceHours(company, "quote", { quoteId: "q1" })).toEqual([20, 40]);
  });

  it("reminds about booking details after an accepted quote on the booking timing", () => {
    // The accepted-quote reminder is a missing_info reminder that names the quote (lib/sales/agent.ts).
    expect(sequenceHours(company, "missing_info", { quoteId: "q1" })).toEqual([30, 90, 200]);
  });

  it("gives dated check-ins no sequence of their own", () => {
    expect(sequenceHours(company, "requested_date")).toEqual([]);
  });

  it("writes previews from the same templates the agent sends", () => {
    const voice = { company: "Bright Home", tone: "warm" as const, signature: null, firstContact: false, channel: "sms" as const };
    expect(quoteReminder("Dana Lee", voice, { service: "Standard clean", totalCents: 18000, validUntil: "June 9" })).toContain("Checking in on your Standard clean quote ($180.00)");
    expect(questionMessage("Dana", { ...voice, firstContact: true }, { service: null, ask: [], answered: null })).toContain("Bright Home's assistant");
  });
});
