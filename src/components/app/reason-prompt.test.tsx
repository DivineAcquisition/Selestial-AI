import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { ReasonForm } from "./reason-prompt";

describe("the reason dialog", () => {
  it("asks with a labelled, required field and names both ways out", () => {
    const html = renderToStaticMarkup(<ReasonForm options={{ title: "Why is this visit skipped?", confirmLabel: "Skip the visit", hint: "Kept with the plan." }} onDone={() => undefined} />);
    expect(html).toContain(">Reason<");
    expect(html).toContain("Kept with the plan.");
    expect(html).toContain("Skip the visit");
    expect(html).toContain("Go back");
    expect(html).toMatch(/aria-required="true"|required=""/);
  });
});
