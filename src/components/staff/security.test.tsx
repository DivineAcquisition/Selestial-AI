/**
 * Staff › Security: counts by category, the latest events with ids and kinds only, and an honest answer for
 * staff who aren't admins.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const NOW = Date.now();
const MINUTE = 60_000;

let overview: unknown;

vi.mock("convex/react", () => ({ useQuery: () => overview }));
vi.mock("next/navigation", () => ({ usePathname: () => "/staff/security", useRouter: () => ({ push: () => {} }) }));

const { SecurityPage } = await import("./security");

const counts = (week: number) =>
  ["sign_in", "access_refused", "permissions", "staff", "support", "exports", "deletion", "credentials", "files", "suspicious", "money"].map((category) => ({ category, label: category, day: 0, week: category === "access_refused" ? week : 0, warnings: category === "access_refused" ? week : 0 }));

describe("Staff › Security", () => {
  it("shows counts, counted signals with how many times, and who and what by kind and short id", () => {
    overview = {
      counts: counts(12),
      countsComplete: true,
      retentionDays: 395,
      rows: [
        { id: "e1", type: "access.webhook_signature_refused", category: "access_refused", categoryLabel: "Access refused", severity: "warning", company: null, actor: null, subject: null, account: null, detail: "/webhooks/telnyx", count: 12, firstAt: NOW - 50 * MINUTE, at: NOW - 2 * MINUTE },
        { id: "e2", type: "member.role_changed", category: "permissions", categoryLabel: "Permission changes", severity: "notice", company: { id: "k1", name: "Alpha Cleaning" }, actor: { kind: "member", id: "members_abcdef123456" }, subject: { table: "members", id: "m2" }, account: null, detail: "role=manager", count: 1, firstAt: NOW - 5 * MINUTE, at: NOW - 5 * MINUTE },
      ],
    };
    const html = renderToStaticMarkup(<SecurityPage />);
    expect(html).toContain("Access webhook signature refused");
    expect(html).toContain("12 times");
    expect(html).toContain("/webhooks/telnyx");
    expect(html).toContain("Alpha Cleaning");
    expect(html).toContain("by member …123456");
    expect(html).toContain("role=manager");
    expect(html).toContain("Kept 395 days");
  });

  it("says when the week had more events than it counted", () => {
    overview = { counts: counts(5000), countsComplete: false, retentionDays: 395, rows: [] };
    const html = renderToStaticMarkup(<SecurityPage />);
    expect(html).toContain("these are at least the numbers shown");
    expect(html).toContain("No security events yet");
  });

  it("tells staff who aren't admins why they can't see it", () => {
    overview = null;
    expect(renderToStaticMarkup(<SecurityPage />)).toContain("Only staff admins can see security events");
  });
});
