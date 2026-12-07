import { describe, expect, it } from "vitest";

import { readByRule } from "./interpret";

const read = (text: string) => readByRule({ text, requirements: [], lastAsked: null, quoteOut: false }).intent;

describe("the Sales rules reader: asking for time", () => {
  it("reads a later date as more time only when it isn't when they want someone to come", () => {
    expect(read("Let's talk next month.")).toBe("defer");
    expect(read("Not right now, maybe later.")).toBe("defer");
    expect(read("I'll get back to you.")).toBe("defer");
    expect(read("Can someone come by for a walkthrough next week?")).toBe("question");
    expect(read("We'd like to start next month.")).toBe("other");
    expect(read("Is anyone available next week?")).toBe("question");
  });
});
