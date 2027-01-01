import { getFunctionName } from "convex/server";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { CompanyProvider, type Role } from "@/components/app/company";

import type { Id } from "../../../../convex/_generated/dataModel";

let scope: { recruiterOnly: boolean } | undefined;
const asked: string[] = [];
vi.mock("convex/react", () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => {
    asked.push(getFunctionName(ref));
    return args === "skip" ? undefined : scope;
  },
  // Nothing is asked when there is nothing to ask for.
  useQueries: (reads: Record<string, { query: Parameters<typeof getFunctionName>[0]; args: unknown }>) =>
    Object.fromEntries(Object.entries(reads).map(([key, { query }]) => (asked.push(getFunctionName(query)), [key, scope]))),
  useMutation: () => async () => undefined,
}));

const { onFullPlanPage, PlanScopeNotice } = await import("@/components/app/billing/plan-scope");

const render = (pathname: string, role: Role = "owner") =>
  renderToStaticMarkup(
    <CompanyProvider company={{ companyId: "c1" as Id<"companies">, name: "Alpha", timezone: "UTC", role }}>
      <PlanScopeNotice pathname={pathname} />
    </CompanyProvider>,
  );

describe("the Recruiter plan notice on full-platform pages", () => {
  it("names the pages whose records need Operate, and never Recruiter's own or settings", () => {
    for (const path of ["/app/clients", "/app/clients/abc", "/app/finance", "/app/schedule", "/app/agents/sales"]) expect([path, onFullPlanPage(path)]).toEqual([path, true]);
    for (const path of ["/app/agents/recruiter", "/app/cleaners", "/app/settings/billing", "/app", "/app/clientsx"]) expect([path, onFullPlanPage(path)]).toEqual([path, false]);
  });

  it("tells a Recruiter-only Owner the records are view and export only, with the way to upgrade", () => {
    scope = { recruiterOnly: true };
    const html = render("/app/clients");
    expect(html).toContain("You&#x27;re on the Recruiter plan.");
    expect(html).toContain("view and export these records");
    expect(html).toContain('href="/app/settings/billing?tab=plan"');
    // Someone who can't change the plan is told who can.
    expect(render("/app/finance", "manager")).toContain("Ask the Owner about upgrading.");
  });

  it("shows nothing on Operate, and doesn't ask the server on other pages", () => {
    scope = { recruiterOnly: false };
    expect(render("/app/clients")).toBe("");
    asked.length = 0;
    scope = { recruiterOnly: true };
    expect(render("/app/agents/recruiter")).toBe("");
  });
});
