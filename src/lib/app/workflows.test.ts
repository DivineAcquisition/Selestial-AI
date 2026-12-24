import { describe, expect, it } from "vitest";

import { builtInWorkflowHref, hubReturn, workflowHref } from "./workflows";

describe("workflow addresses", () => {
  it("opens a built-in workflow on its agent's screen and keeps the query", () => {
    expect(builtInWorkflowHref("application_reminders", { revision: "3", record: ["a", "b"] })).toBe("/app/agents/recruiter/playbook?revision=3&record=a&record=b#workflows");
    expect(builtInWorkflowHref("recruiter.application_reminders")).toBe("/app/agents/recruiter/playbook#workflows");
    expect(builtInWorkflowHref("k17abc")).toBeNull();
  });
  it("returns only to the hub, with the state it was left in", () => {
    expect(hubReturn("/app/workflows?tab=runs&agent=sales")).toBe("/app/workflows?tab=runs&agent=sales");
    for (const bad of [null, "", "https://example.com", "//example.com", "/app/workflowsx", "/app/settings"]) expect(hubReturn(bad)).toBe("/app/workflows");
    expect(workflowHref("a b", { from: "x" })).toBe("/app/workflows/a%20b?from=x");
  });
});
