import { describe, expect, it } from "vitest";

import { aboutNumber } from "./aboutNumber";

describe("a size as a list writes it", () => {
  it.each<[string | undefined, number | null]>([
    ["51-200", 126],
    ["11 \u2013 50 employees", 31],
    ["1,001 to 5,000", 3001],
    ["1k-5k", 3000],
    ["1-5k", 3000],
    ["1,200", 1200],
    ["10+", 10],
    ["about 7 cleaners", 7],
    ["12", 12],
    ["5-Oct", 5],
    ["five", null],
    ["", null],
    [undefined, null],
  ])("reads %s as %s", (text, number) => {
    expect(aboutNumber(text)).toBe(number);
  });
});
