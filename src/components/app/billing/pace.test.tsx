import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { cyclePace, roundish } from "../../../../convex/lib/billing/pace";

vi.mock("convex/react", () => ({ useQuery: () => undefined, useMutation: () => async () => undefined }));
vi.mock("next/link", () => ({ default: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) => <a href={href} {...rest}>{children}</a> }));

const { CyclePace } = await import("./usage");

const DAY = 86_400_000;
const start = Date.UTC(2026, 11, 1);
const base = { cycleStart: start, nextResetAt: start + 30 * DAY, firstUseAt: start - 40 * DAY };

describe("cycle pace", () => {
  it("makes no estimate without real history", () => {
    expect(cyclePace({ ...base, now: start + 3 * DAY, used: 400, available: 4_600 }).state).toBe("too_early");
    expect(cyclePace({ ...base, firstUseAt: start, now: start + 10 * DAY, used: 400, available: 4_600 }).state).toBe("too_early");
    expect(cyclePace({ ...base, nextResetAt: null, now: start + 10 * DAY, used: 400, available: 4_600 }).state).toBe("too_early");
  });

  it("says a comfortable pace fits, as a rounded range", () => {
    const pace = cyclePace({ ...base, now: start + 10 * DAY, used: 1_000, available: 4_000 });
    expect(pace.state).toBe("fits");
    if (pace.state === "fits") {
      expect(pace.low % 100).toBe(0);
      expect(pace.high).toBeGreaterThan(pace.low);
      expect(pace.words).toMatch(/about 2,600 to 3,400 credits by December 31, within the 5,000 you have/);
    }
  });

  it("calls a pace near the allowance close, and one well over it short, with a run-out date", () => {
    expect(cyclePace({ ...base, now: start + 10 * DAY, used: 1_600, available: 3_400 }).state).toBe("tight");
    const over = cyclePace({ ...base, now: start + 10 * DAY, used: 2_500, available: 2_500 });
    expect(over.state).toBe("over");
    if (over.state === "over") {
      expect(over.runsOutAt).not.toBeNull();
      expect(over.words).toMatch(/may run out around/);
    }
  });

  it("rounds to steps that suit the size", () => {
    expect(roundish(3)).toBe(5);
    expect(roundish(1_234)).toBe(1_200);
    expect(roundish(11_130)).toBe(11_250);
  });
});

describe("Usage › Will this cycle's credits last?", () => {
  it("shows the verdict, the range, larger work and the Creative Studio limit in plain words", () => {
    const pace = cyclePace({ ...base, now: start + 10 * DAY, used: 2_500, available: 2_500 });
    const html = renderToStaticMarkup(<CyclePace data={{ pace, upcoming: [{ id: "x" as never, label: "Marketing · Creative Studio · Video generated", credits: 200, held: true }], creative: { limit: 500, used: 240 } }} />);
    expect(html).toContain("Likely to run short");
    expect(html).toContain("Buy credits");
    expect(html).toContain("only new AI work pauses");
    expect(html).toContain("200 credits held");
    expect(html).toContain("240</span> of <span class=\"tabular-nums\">500</span> credits used");
    expect(html).not.toMatch(/token|claude|sonnet|opus|haiku|margin/i);
  });

  it("explains, rather than guesses, when there's too little history", () => {
    const pace = cyclePace({ ...base, now: start + 2 * DAY, used: 50, available: 4_950 });
    const html = renderToStaticMarkup(<CyclePace data={{ pace, upcoming: [], creative: null }} />);
    expect(html).toContain("Estimate not ready");
    expect(html).toContain("isn&#x27;t enough usage history");
    expect(html).not.toContain("Buy credits");
  });
});
