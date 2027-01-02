import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined }), useSearchParams: () => new URLSearchParams() }));
let room: boolean | null = true;
vi.mock("@/components/app/records/inspector", async (original) => ({ ...(await original<typeof import("@/components/app/records/inspector")>()), useRoom: () => ({ room, marker: null }) }));

const { RecordSplit } = await import("./record-split");
const { RecordBeside } = await import("@/components/app/records/beside");
const beside = (over: Partial<Parameters<typeof RecordBeside>[0]> = {}) => renderToStaticMarkup(<RecordBeside openId="k57a2b3c4d5e6f7g" label="Client" back="Clients" onClose={() => undefined} list={<p>The list</p>} record={<h2>Marcus Reed</h2>} {...over} />);

describe("A list with its record beside it", () => {
  it("draws only the list when nothing is open, with no empty column", () => {
    const html = beside({ openId: null, record: null });
    expect(html).toContain("The list");
    expect(html).not.toContain("<aside");
    expect(html).not.toContain("@4xl/main:grid-cols");
  });

  it("puts the record beside the list where there is room, named, with a close and a link to copy", () => {
    const html = beside();
    expect(html).toMatch(/<aside[^>]*aria-label="Client"/);
    expect(html).toContain("@4xl/main:grid-cols-[minmax(0,1fr)_");
    expect(html).toContain("Marcus Reed");
    expect(html).toContain("Copy a link to this");
    expect(html).toContain('aria-label="Close the client"');
    // The record's layout follows the panel, not the window.
    expect(html).toContain("@container/record");
    // List first in the source, so a screen reader meets the list, then the record.
    expect(html.indexOf("The list")).toBeLessThan(html.indexOf("Marcus Reed"));
  });

  it("draws the record nowhere until the room is known, and not beside the list where there is none", () => {
    for (const known of [null, false]) {
      room = known;
      expect(beside()).not.toContain("<aside");
    }
    room = true;
  });

  it("gives a record with its own columns more room when asked", () => {
    expect(beside({ wide: true, label: "Quality case" })).toContain("@4xl/main:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]");
  });

  it("gives the whole page to a record that asks for it, with the way back to its list", () => {
    const html = renderToStaticMarkup(<RecordSplit openId="k57a2b3c4d5e6f7g" label="Deal" back="Pipeline" onClose={() => undefined} list={<p>The list</p>} record={<h2>Maya Patel</h2>} />);
    expect(html).toContain("Pipeline");
    expect(html).toContain("Maya Patel");
    expect(html).not.toContain("The list");
  });
});
