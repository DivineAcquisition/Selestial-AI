/**
 * Section 32: failures nothing on the screen caught are reported through the same rate-limited, deduplicated path
 * as a screen's quiet failures; browser noise and other origins' scripts are not.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const sent: { error: unknown; area: string }[] = [];
vi.mock("@/lib/app/report-failure", () => {
  const report = () => (error: unknown, area: string) => sent.push({ error, area });
  return { useReportFailure: report, useReportFailureIfConnected: report };
});

const { worthReporting } = await import("./unhandled-failures");

const ORIGIN = "https://selestial.io";

describe("unhandled browser failures", () => {
  it("reports this app's own exceptions and skips noise and other origins", () => {
    expect(worthReporting({ error: new TypeError("x is undefined"), message: "x is undefined", filename: `${ORIGIN}/_next/static/chunks/app.js` }, ORIGIN)).toBe(true);
    expect(worthReporting({ error: new Error("boom"), message: "boom", filename: "chrome-extension://abc/content.js" }, ORIGIN)).toBe(false);
    expect(worthReporting({ error: new Error("ResizeObserver loop completed with undelivered notifications."), message: "ResizeObserver loop completed with undelivered notifications." }, ORIGIN)).toBe(false);
    expect(worthReporting({ error: undefined, message: "Script error." }, ORIGIN)).toBe(false);
    expect(worthReporting({ error: "a string", message: "a string" }, ORIGIN)).toBe(false);
  });

  it("the workspace error page reports a render failure as app.render", async () => {
    vi.resetModules();
    vi.doMock("@/components/app/recovery", () => ({ Recovery: () => null }));
    // No DOM here: the page's effect runs as it renders.
    vi.doMock("react", async (original) => ({ ...(await original<typeof import("react")>()), useEffect: (effect: () => void) => void effect() }));
    const { default: WorkspaceError } = await import("../../app/(product)/app/error");
    const error = new Error("render failed");
    renderToStaticMarkup(<WorkspaceError error={error} retry={() => {}} />);
    expect(sent).toContainEqual({ error, area: "app.render" });
  });
});
