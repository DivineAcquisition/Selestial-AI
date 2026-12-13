import { afterEach, describe, expect, it, vi } from "vitest";

import { openInNewTab } from "./new-tab";

type FakeTab = { opener: unknown; closed: boolean; location: { href: string }; close: () => void };

function fakeWindow(tab: FakeTab | null) {
  const assign = vi.fn();
  const open = vi.fn(() => tab);
  vi.stubGlobal("window", { open, location: { assign } });
  return { open, assign };
}

const tab = (): FakeTab => {
  const t: FakeTab = { opener: "page", closed: false, location: { href: "" }, close: () => (t.closed = true) };
  return t;
};

afterEach(() => vi.unstubAllGlobals());

describe("openInNewTab", () => {
  it("opens the tab during the click, cut off from this page, then sends it to the address", async () => {
    const t = tab();
    const { open } = fakeWindow(t);
    let resolve!: (url: string) => void;
    const pending = openInNewTab(() => new Promise<string>((r) => (resolve = r)));
    expect(open).toHaveBeenCalledWith("", "_blank");
    expect(t.opener).toBeNull();
    resolve("https://files.test/a.pdf");
    expect(await pending).toBe(true);
    expect(t.location.href).toBe("https://files.test/a.pdf");
  });

  it("closes the tab when there is nothing to open or the request fails", async () => {
    const empty = tab();
    fakeWindow(empty);
    expect(await openInNewTab(async () => null)).toBe(false);
    expect(empty.closed).toBe(true);

    const failed = tab();
    fakeWindow(failed);
    await expect(openInNewTab(async () => Promise.reject(new Error("refused")))).rejects.toThrow("refused");
    expect(failed.closed).toBe(true);
  });

  it("opens the address here when the browser refused a new tab", async () => {
    const { assign } = fakeWindow(null);
    expect(await openInNewTab(async () => "https://files.test/b.pdf")).toBe(true);
    expect(assign).toHaveBeenCalledWith("https://files.test/b.pdf");
  });
});
