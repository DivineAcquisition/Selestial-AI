/**
 * Section 32: the workspace error screen reports a render failure through the Convex client when there is one. It
 * must also render when the providers above it are what failed: then nothing is sent and nothing throws.
 */
import { ConvexProvider, type ConvexReactClient } from "convex/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/components/app/company", () => ({ useOptionalCompany: () => ({ companyId: "company1" }) }));

const { resetFailureReportsForTests, useReportFailureIfConnected } = await import("./report-failure");

type Report = (error: unknown, area: string) => void;
let captured: Report | null = null;
const keep = (report: Report) => {
  captured = report;
};
function Capture({ onReport }: { onReport: (report: Report) => void }) {
  onReport(useReportFailureIfConnected());
  return null;
}

const serverFailure = () => new Error("[CONVEX Q(inbox:list)] [Request ID: 1] Server Error");

describe("reporting from a screen that may have no client", () => {
  afterEach(() => {
    resetFailureReportsForTests();
    captured = null;
    vi.unstubAllGlobals();
  });

  it("sends kind, area and route through the client when there is one", () => {
    vi.stubGlobal("window", { location: { pathname: "/app/inbox" } });
    const mutation = vi.fn(() => Promise.resolve(null));
    renderToStaticMarkup(
      <ConvexProvider client={{ mutation } as unknown as ConvexReactClient}>
        <Capture onReport={keep} />
      </ConvexProvider>,
    );
    captured?.(serverFailure(), "app.render");
    expect(mutation).toHaveBeenCalledTimes(1);
    expect((mutation.mock.calls[0] as unknown[])[1]).toEqual(expect.objectContaining({ companyId: "company1", area: "app.render", kind: "server" }));
  });

  it("sends nothing, and doesn't fail, without a client", () => {
    vi.stubGlobal("window", { location: { pathname: "/app/inbox" } });
    renderToStaticMarkup(<Capture onReport={keep} />);
    expect(captured).not.toBeNull();
    expect(() => captured?.(serverFailure(), "app.render")).not.toThrow();
  });
});
