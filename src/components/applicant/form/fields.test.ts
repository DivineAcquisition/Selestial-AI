import { describe, expect, it } from "vitest";

import { answerText, fitsBeside } from "./fields";

const field = (kind: string) => ({ key: "x", label: "X", kind }) as unknown as Parameters<typeof answerText>[0];

describe("an applicant's answers, read back to them", () => {
  it("writes a phone number the way people do, however it was kept", () => {
    for (const kept of ["15125550199", "5125550199", "+15125550199"]) expect(answerText(field("phone"), kept)).toBe("(512) 555-0199");
    // Not a US number, or not a phone question: as they typed it.
    expect(answerText(field("phone"), "442079460018")).toBe("442079460018");
    expect(answerText(field("text"), "5125550199")).toBe("5125550199");
  });

  it("puts an answer under its question when both don't fit a phone's width", () => {
    expect(fitsBeside("Email address", "dana@example.test")).toBe(true);
    expect(fitsBeside("How many jobs could you take in a usual week?", "Not answered")).toBe(false);
    expect(fitsBeside("Which days and hours can you usually work?", "Saturday 9am to 4pm; Sunday 9am to 4pm")).toBe(false);
  });
});
