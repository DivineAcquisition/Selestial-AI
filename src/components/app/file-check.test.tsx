import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { FileCheckNote } from "./file-check";

describe("the file check note", () => {
  it("says what the check found, never that a file is safe", () => {
    const html = (check: Parameters<typeof FileCheckNote>[0]["check"]) => renderToStaticMarkup(<FileCheckNote check={check} />);
    expect(html({ status: "checking", words: "Checking file", usable: true })).toContain("Checking file");
    expect(html({ status: "not_scanned", words: "Ready", usable: true })).toMatch(/title="[^"]*not scanned/);
    expect(html({ status: "rejected", words: "Not accepted: the file isn&#x27;t the type it says", usable: false })).toMatch(/role="status"/);
    expect(html(null)).toBe("");
    for (const status of ["checking", "not_scanned", "clean", "scan_failed"]) expect(html({ status, words: "Ready", usable: true }).toLowerCase()).not.toMatch(/\bsafe\b/);
  });
});
