import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { EmptyState } from "./empty";
import { RunBadge, StatusPill, type StatusTone } from "./status";

describe("The shared status pill and empty state", () => {
  it("draws every tone with an icon and words, never colour alone, and spins only for work running now", () => {
    for (const tone of ["neutral", "working", "info", "attention", "done", "failed"] as StatusTone[]) {
      const html = renderToStaticMarkup(<StatusPill tone={tone} label={`Label ${tone}`} />);
      expect(html).toContain("<svg");
      expect(html).toContain(`Label ${tone}`);
      expect(html.includes("animate-spin"), tone).toBe(tone === "working");
      if (tone === "working") expect(html).toContain("motion-reduce:animate-none");
    }
    // A run's stored state uses the same pill.
    expect(renderToStaticMarkup(<RunBadge state="failed" />)).toContain("text-destructive-foreground");
  });

  it("says what is empty and, when there is one, the next step", () => {
    const html = renderToStaticMarkup(<EmptyState title="No applicants yet." detail="Share your application link." action={<a href="/x">Copy link</a>} />);
    expect(html).toContain("No applicants yet.");
    expect(html).toContain("Share your application link.");
    expect(html).toContain('href="/x"');
    expect(renderToStaticMarkup(<EmptyState inline title="Nothing yet." />)).not.toContain("border-dashed");
  });
});
