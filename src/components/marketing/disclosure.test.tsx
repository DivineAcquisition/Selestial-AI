import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { Disclosure, revealHash } from "@/components/marketing/disclosure";

/** A small tree of the DOM members revealHash reads: page > details#platform > div > span#inner. */
function page() {
  const root = { tagName: "MAIN", parentElement: null };
  const details = { tagName: "DETAILS", open: false, parentElement: root, scrollIntoView: vi.fn() };
  const div = { tagName: "DIV", parentElement: details };
  const inner = { tagName: "SPAN", parentElement: div, scrollIntoView: vi.fn() };
  const section = { tagName: "SECTION", parentElement: root, scrollIntoView: vi.fn() };
  const byId: Record<string, unknown> = { platform: details, inner, control: section };
  return { details, inner, section, doc: { getElementById: (id: string) => byId[id] ?? null } };
}

describe("deep links into collapsed details", () => {
  it("opens the details an address names, and brings it below the header", () => {
    const { details, doc } = page();
    expect(revealHash(doc, "#platform")).toBe(true);
    expect(details.open).toBe(true);
    expect(details.scrollIntoView).toHaveBeenCalledWith({ block: "start" });
  });

  it("opens the details that holds an address inside it", () => {
    const { details, inner, doc } = page();
    expect(revealHash(doc, "#inner")).toBe(true);
    expect(details.open).toBe(true);
    expect(inner.scrollIntoView).toHaveBeenCalled();
  });

  it("leaves visible sections, unknown and malformed addresses to the browser", () => {
    const { section, doc } = page();
    expect(revealHash(doc, "#control")).toBe(false);
    expect(section.scrollIntoView).not.toHaveBeenCalled();
    expect(revealHash(doc, "#nowhere")).toBe(false);
    expect(revealHash(doc, "")).toBe(false);
    expect(revealHash(doc, "#%E0%A4%A")).toBe(false);
  });

  it("does nothing more once the details is already open", () => {
    const { details, doc } = page();
    details.open = true;
    expect(revealHash(doc, "#platform")).toBe(false);
  });

  it("renders a native, keyboard-reachable disclosure that keeps its address and clears the sticky header", () => {
    const html = renderToStaticMarkup(
      <Disclosure id="platform" summary="Look around the workspace">
        <p>Inside</p>
      </Disclosure>,
    );
    expect(html).toMatch(/^<details id="platform" class="[^"]*scroll-mt-24/);
    expect(html).toContain("<summary");
    expect(html).toContain("<p>Inside</p>");
  });
});
