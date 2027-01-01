import { describe, expect, it } from "vitest";

import { allowedDuringSetup, isSetupPage, safeSetupPath, setupDestination } from "./routes";

describe("Where an Owner may go during setup", () => {
  it("allows the pages setup sends them to, including where OAuth returns, and nothing else", () => {
    for (const path of ["/app/setup", "/app/setup/business", "/app/settings/connected-apps", "/app/settings/connected-apps/quo", "/app/integrations", "/app/agents/recruiter/applicants", "/app/cleaners/import", "/app/migration", "/app/migration/review", "/app/services/abc123", "/app/agents/sales/booking-forms/xyz", "/app/approvals", "/app/settings/billing", "/app/texting", "/app/schedule", "/app/agents/marketing/campaigns/abc", "/app/agents/prospector/playbook", "/app/agents/customer-care/playbook", "/app/agents/quality/standards", "/app/agents/retention/playbook", "/app/settings/agents"]) {
      expect(allowedDuringSetup(path), path).toBe(true);
    }
    for (const path of ["/app", "/app/chat", "/app/settings", "/app/settings/people", "/app/agents/sales/conversations", "/app/agents/marketing/results", "/app/cleaners/abc", "/app/approvalsx", "/app/setupx", "/app/schedule/abc"]) {
      expect(allowedDuringSetup(path), path).toBe(false);
    }
    expect(isSetupPage("/app/setup?step=build")).toBe(true);
    expect(setupDestination("/app/settings/connected-apps?result=failed")).toBe("integration");
    expect(setupDestination("/app/agents/recruiter/applicants/")).toBe("inbox");
  });

  it("follows only same-site paths setup allows, so a return address can never redirect elsewhere", () => {
    expect(safeSetupPath("/app/settings/connected-apps?tool=gmail&result=confirm")).toBe("/app/settings/connected-apps?tool=gmail&result=confirm");
    expect(safeSetupPath("/app/setup?step=context")).toBe("/app/setup?step=context");
    // A link to one part of a page keeps it, and only when it is a plain name.
    expect(safeSetupPath("/app/agents/retention/playbook#follow-up-plan")).toBe("/app/agents/retention/playbook#follow-up-plan");
    expect(safeSetupPath("/app/setup?step=result#ready")).toBe("/app/setup?step=result#ready");
    expect(safeSetupPath("/app/setup#<script>")).toBe("/app/setup");
    expect(safeSetupPath("/app/agents/dispatch?open=task:k17abc")).toBe("/app/agents/dispatch?open=task:k17abc");
    expect(safeSetupPath("/app/agents/dispatch?next=javascript:x")).toBe("/app/agents/dispatch");
    for (const raw of ["https://evil.example/app/setup", "//evil.example/app/setup", "/\\evil.example", "/app/../evil", "/%2F%2Fevil.example", "javascript:alert(1)", "/app/chat", "", null, undefined, "/app/setup\u0000", "/app/setup?next=<script>"]) {
      expect(safeSetupPath(raw as string), String(raw)).toBe(raw === "/app/setup?next=<script>" ? "/app/setup" : null);
    }
  });
});
