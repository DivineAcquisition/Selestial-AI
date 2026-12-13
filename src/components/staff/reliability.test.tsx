/**
 * Staff › Reliability: held and refused files with why, and screen failures grouped by where, counts only.
 * Nothing on the page opens a file or names who reported a failure.
 */
import { getFunctionName } from "convex/server";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const NOW = Date.now();
const MINUTE = 60_000;

let intake: unknown;
let failures: unknown;

vi.mock("convex/react", () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0]) => (getFunctionName(ref) === "fileChecks:overview" ? intake : failures),
  useMutation: () => async () => ({ started: true }),
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/staff/reliability", useRouter: () => ({ push: () => {} }) }));

const { ReliabilityPage } = await import("./reliability");

describe("Staff › Reliability", () => {
  it("shows the scanner honestly, held and refused files with why, and grouped screen failures", () => {
    intake = {
      scanner: "none",
      capped: 1000,
      last7Days: { checking: 0, not_scanned: 12, clean: 0, scan_failed: 1, rejected: 1, infected: 0, missing: 0 },
      flagged: [
        { id: "c1", companyId: "k1", source: "email.attachment", fromLink: true, declaredType: "application/pdf", detected: "markup", size: 2048, status: "rejected", reason: "Its contents are not a PDF.", at: NOW - 5 * MINUTE, deleted: false, legacy: false },
        { id: "c2", companyId: "k1", source: "chat.upload", fromLink: false, declaredType: "image/png", detected: null, size: 3 * 1024 * 1024, status: "scan_failed", reason: null, at: NOW - 90 * MINUTE, deleted: false, legacy: false },
      ],
    };
    failures = {
      since: NOW - 24 * 60 * MINUTE,
      capped: false,
      failures: [{ fingerprint: "inbox.read|server|/app/inbox/:id", area: "inbox.read", kind: "server", route: "/app/inbox/:id", reports: 4, people: 3, workspaces: 2, codes: ["server"], lastAt: NOW - 2 * MINUTE }],
    };
    const html = renderToStaticMarkup(<ReliabilityPage />);
    expect(html).toContain("Reliability");
    expect(html).toContain("not set up");
    expect(html).toContain("never described as safe");
    expect(html).toContain("12 ready, not scanned");
    expect(html).toContain("Not its type");
    expect(html).toContain("from outside the workspace");
    expect(html).toContain("Says application/pdf, is markup");
    expect(html).toContain("Held");
    expect(html).toContain("Check older files");
    expect(html).toContain("inbox.read");
    expect(html).toContain("/app/inbox/:id");
    expect(html).toContain("4 reports · 3 people · 2 companies");
    expect(html).not.toContain("http");
  });

  it("says plainly when nothing is held and no screen failed", () => {
    intake = { scanner: "ClamAV (FILE_SCAN_URL)", capped: 1000, last7Days: { clean: 3 }, flagged: [] };
    failures = { since: NOW, capped: false, failures: [] };
    const html = renderToStaticMarkup(<ReliabilityPage />);
    expect(html).toContain("ClamAV (FILE_SCAN_URL)");
    expect(html).toContain("No file is held or refused.");
    expect(html).toContain("No screen reported a failure in the last day.");
  });
});
