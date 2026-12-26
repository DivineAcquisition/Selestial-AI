import { describe, expect, it } from "vitest";

import { soundsLike } from "./who";

describe("who a message sounds like it is for", () => {
  it("lights the agents its own words name, and nobody for small talk", () => {
    expect(soundsLike("Cover Thursday and find me two more cleaners")).toEqual(["dispatch", "recruiter"]);
    expect(soundsLike("Send Erin a quote")).toEqual(["sales"]);
    expect(soundsLike("Bring Mrs. Alvarez back")).toEqual(["retention"]);
    expect(soundsLike("Did they upload the photos?")).toEqual(["quality"]);
    expect(soundsLike("Plan a campaign for spring")).toEqual(["marketing"]);
    expect(soundsLike("Hello there")).toEqual([]);
    expect(soundsLike("")).toEqual([]);
  });
});
