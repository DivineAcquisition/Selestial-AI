/**
 * Account health in Help & Support, rendered with fixed data: what each row says, who is offered "Check
 * again", and that a summary never calls a part healthy when it isn't set up or needs a look.
 */
import { getFunctionName } from "convex/server";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Id } from "../../../../convex/_generated/dataModel";

let data: Record<string, unknown> = {};

vi.mock("convex/react", () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => (args === "skip" ? undefined : data[getFunctionName(ref)]),
  useMutation: () => async () => undefined,
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/app/help", useRouter: () => ({ push: () => undefined, replace: () => undefined }) }));

const { AccountHealth, HealthSummary, SnapshotView } = await import("./health");

const companyId = "company1" as Id<"companies">;
const AT = Date.parse("2026-12-03T15:00:00Z");

const base = { details: [], issues: [], checkedAt: null, stale: false, fix: null, guide: null, canCheck: false, noCheck: null, checking: false, unanswered: false, askedAt: null };
const rows = [
  { ...base, key: "email", label: "Email connection", tone: "problem", summary: "An inbox needs reconnecting. Agents can't read new mail there.", details: ["Gmail · hiring@alpha.example: Reconnect needed"], fix: { label: "Reconnect", href: "/app/settings/connected-apps?tool=gmail" }, noCheck: "An inbox that needs reconnecting can't be read until it is reconnected." },
  { ...base, key: "texting", label: "Phone and texting", tone: "working", summary: "Registration is in progress.", checkedAt: AT - 60_000, noCheck: "Selestial checks registrations in progress with the carriers every 30 minutes on its own." },
  { ...base, key: "apps", label: "Other connected apps", tone: "good", summary: "QuickBooks is connected.", checkedAt: AT, canCheck: true },
  { ...base, key: "billing", label: "Plan and billing", tone: "attention", summary: "Your plan is active.", details: ["Credits are running low."], canCheck: true, checkedAt: AT },
  { ...base, key: "setup", label: "Setup", tone: "neutral", summary: "Setup hasn't started." },
];

describe("Account health", () => {
  beforeEach(() => {
    data = { "supportHealth:overview": { tone: "problem", rows, readAt: AT } };
  });

  it("says each part's state, why, and the way to fix it", () => {
    const html = renderToStaticMarkup(<AccountHealth companyId={companyId} role="owner" onReport={() => undefined} />);
    expect(html).toContain("Email connection");
    expect(html).toContain("Needs action");
    expect(html).toContain("Reconnect needed");
    expect(html).toContain('href="/app/settings/connected-apps?tool=gmail"');
    // Something that can't be checked says why, instead of offering a button that does nothing.
    expect(html).toContain("can&#x27;t be read until it is reconnected");
    expect(html).toContain("every 30 minutes on its own");
    // Not set up is never "working".
    expect(html).toContain("Not set up");
    expect(html).toContain("Report a problem");
  });

  it("offers the Owner Check again on billing and other apps, and a Manager only where they may", () => {
    const owner = renderToStaticMarkup(<AccountHealth companyId={companyId} role="owner" onReport={() => undefined} />);
    const manager = renderToStaticMarkup(<AccountHealth companyId={companyId} role="manager" onReport={() => undefined} />);
    expect(owner.match(/Check again/g)).toHaveLength(2);
    expect(manager.match(/Check again/g) ?? []).toHaveLength(0);
    // Billing needs a look, so the Manager is told who can check it rather than shown nothing.
    expect(manager).toContain("Only the Owner can check this again.");
  });

  it("puts what needs a look first on Help's home, and never says all good when something does", () => {
    const html = renderToStaticMarkup(<HealthSummary companyId={companyId} onOpen={() => undefined} />);
    expect(html).toContain("2 parts of your account need a look");
    expect(html).toContain("Email connection:");
    expect(html).not.toContain("Nothing Selestial checks needs your attention");

    data["supportHealth:overview"] = { tone: "good", rows: rows.filter((row) => row.tone === "good" || row.tone === "neutral"), readAt: AT };
    const calm = renderToStaticMarkup(<HealthSummary companyId={companyId} onOpen={() => undefined} />);
    expect(calm).toContain("Nothing Selestial checks needs your attention.");
  });

  it("shows a request's status as it was when it was sent", () => {
    const html = renderToStaticMarkup(<SnapshotView snapshot={{ at: AT, rows: [{ key: "email", label: "Email connection", tone: "problem", summary: "An inbox needs reconnecting.", details: [], issues: [], checkedAt: null, stale: false }] }} />);
    expect(html).toContain("as Selestial had it at");
    expect(html).toContain("Not confirmed at the time");
  });
});
