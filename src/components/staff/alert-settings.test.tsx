/**
 * Staff › Operations › Staff alerts: who alerts reach and when, readable by every staff member, editable by admins.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

let view: unknown;
vi.mock("convex/react", () => ({ useQuery: () => view, useMutation: () => async () => null }));

const { AlertSettingsPanel } = await import("./alert-settings");

const base = {
  minSeverity: "high",
  textCritical: true,
  cooldownMinutes: 60,
  chosen: false,
  updatedBy: null,
  updatedAt: null,
  canEdit: false,
  staff: [
    { id: "s1", name: "Ada Admin", role: "admin", receiving: true, phoneConfirmed: true },
    { id: "s2", name: "Rae Reviewer", role: "reviewer", receiving: false, phoneConfirmed: false },
  ],
};

describe("Staff alerts panel", () => {
  it("says who alerts reach and when, and offers Change only to an admin", () => {
    view = base;
    let html = renderToStaticMarkup(<AlertSettingsPanel />);
    expect(html).toContain("high and critical incidents");
    expect(html).toContain("Ada Admin");
    expect(html).not.toContain("Rae Reviewer");
    expect(html).toContain("every admin and support member");
    expect(html).toContain("60 minutes");
    expect(html).toContain("Defaults: nobody has changed these yet.");
    expect(html).not.toContain(">Change<");

    view = { ...base, canEdit: true, textCritical: false, cooldownMinutes: 0, chosen: true, updatedBy: "Ada Admin", updatedAt: Date.UTC(2026, 11, 13) };
    html = renderToStaticMarkup(<AlertSettingsPanel />);
    expect(html).toContain(">Change<");
    expect(html).toContain("Off: email only.");
    expect(html).toContain("None: every new open period alerts");
    expect(html).toContain("Last changed by Ada Admin");
  });
});
