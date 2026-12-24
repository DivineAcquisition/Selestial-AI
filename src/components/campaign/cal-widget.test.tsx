/**
 * Cal.com's embed.js throws "Cal is not defined" unless `window.Cal` is already its queueing stub with a `q`
 * (December 9, 2026: /book-a-call and /ai-team showed "The calendar didn't load" for every visitor because
 * the script was added before the stub). These pin the stub's shape to Cal.com's own snippet.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams("utm_source=meta") }));

const { CalWidget, embedTracking, installCalStub } = await import("./cal-widget");

describe("Cal.com's stub", () => {
  it("exists with a queue before the script, as embed.js requires", () => {
    const win: { Cal?: ReturnType<typeof installCalStub> } = {};
    const cal = installCalStub(win);
    expect(win.Cal).toBe(cal);
    expect(Array.isArray(cal.q)).toBe(true);
    expect(cal.ns).toEqual({});
  });

  it("gives each namespace its own queue and tells Cal.com to set it up, like Cal.com's snippet", () => {
    const win: { Cal?: ReturnType<typeof installCalStub> } = {};
    const cal = installCalStub(win);
    cal("init", "selestial-1", { origin: "https://app.cal.com" });
    const api = cal.ns["selestial-1"];
    expect(api.q).toEqual([["init", "selestial-1", { origin: "https://app.cal.com" }]]);
    expect(cal.q).toEqual([["initNamespace", "selestial-1"]]);
    api("inline", { calLink: "someone/30min" });
    expect(api.q[1]).toEqual(["inline", { calLink: "someone/30min" }]);
    // A second init of the same namespace keeps its queue.
    cal("init", "selestial-1", {});
    expect(cal.ns["selestial-1"]).toBe(api);
  });

  it("is installed once: a second call returns the stub already there (or Cal.com's, once loaded)", () => {
    const win: { Cal?: ReturnType<typeof installCalStub> } = {};
    const first = installCalStub(win);
    expect(installCalStub(win)).toBe(first);
  });
});

describe("the calendar before it loads", () => {
  it("reserves its height and shows the loading status, never a failure, on the server", () => {
    const html = renderToStaticMarkup(<CalWidget height={650} renderStatus={(state) => <p>status:{state}</p>} />);
    expect(html).toContain("min-height:650px");
    expect(html).toContain("status:loading");
    expect(html).not.toContain("status:failed");
  });
});

describe("campaign parameters", () => {
  it("go to Cal.com both plain and as metadata, the only form its signed webhook returns", () => {
    expect(embedTracking({ utm_source: "facebook", utm_id: "12" })).toEqual({ utm_source: "facebook", utm_id: "12", "metadata[utm_source]": "facebook", "metadata[utm_id]": "12" });
    expect(embedTracking({})).toEqual({});
  });
});
