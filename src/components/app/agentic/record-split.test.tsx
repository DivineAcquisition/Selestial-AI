import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined }), useSearchParams: () => new URLSearchParams() }));

const { RecordSplit } = await import("./record-split");

describe("A list with its record beside it", () => {
  it("draws only the list when nothing is open", () => {
    const html = renderToStaticMarkup(<RecordSplit openId={null} label="Client" onClose={() => undefined} list={<p>The list</p>} record={null} />);
    expect(html).toContain("The list");
    expect(html).not.toContain("<aside");
    expect(html).not.toContain("@4xl/main:grid-cols");
  });

  it("puts the record beside the list from @4xl, under it below that, with a close and a link to copy", () => {
    const html = renderToStaticMarkup(<RecordSplit openId="k57a2b3c4d5e6f7g" label="Client" onClose={() => undefined} list={<p>The list</p>} record={<h2>Marcus Reed</h2>} />);
    // One column by default (so the record is under the list), two from a 56rem content width.
    expect(html).toContain("grid-cols-[minmax(0,1fr)]");
    expect(html).toContain("@4xl/main:grid-cols-[minmax(0,1fr)_minmax(22rem,30rem)]");
    expect(html).toContain('aria-label="Client"');
    expect(html).toContain("@4xl/main:sticky");
    expect(html).toContain("Marcus Reed");
    expect(html).toContain("Copy a link to this");
    expect(html).toContain('aria-label="Close the client"');
    // The record's layout follows the panel, not the window.
    expect(html).toContain("@container/record");
    // List first in the source, so a narrow screen and a screen reader meet the list, then the record.
    expect(html.indexOf("The list")).toBeLessThan(html.indexOf("Marcus Reed"));
  });

  it("gives a record with its own columns more room when asked", () => {
    const html = renderToStaticMarkup(<RecordSplit wide openId="k57a2b3c4d5e6f7g" label="Quality case" onClose={() => undefined} list={null} record={null} />);
    expect(html).toContain("@4xl/main:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]");
  });
});
