/** Looking at one branch, and a Supervisor's workspace, from what the test backend answered (tests/fixtures/branchScreens.json). */
import { getFunctionName, makeFunctionReference } from "convex/server";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import recorded from "../../../tests/fixtures/branchScreens.json";
import type { Id } from "../../../convex/_generated/dataModel";
import { branchClient } from "@/lib/app/branch-view";
import { BranchLine, BranchSwitch } from "./branch-switch";
import { BranchesPanel, roleOptions } from "./settings/branches";
import { SupervisorWorkspace } from "./supervisor";

type Ref = Parameters<typeof getFunctionName>[0];
let data: Record<string, unknown> = {};
const asked = new Set<string>();
let path = "/app/buildings";
const answer = (ref: Ref, args?: unknown) => {
  if (args === "skip") return undefined;
  asked.add(getFunctionName(ref));
  return data[getFunctionName(ref)];
};
vi.mock("convex/react", () => ({ useQuery: (ref: Ref, args?: unknown) => answer(ref, args), useMutation: () => vi.fn(), useAction: () => vi.fn(), useConvex: () => ({}), ConvexProvider: ({ children }: { children: React.ReactNode }) => children }));
vi.mock("@/lib/app/stable-query", () => ({ useStableQuery: (ref: Ref, args?: unknown) => answer(ref, args) }));
vi.mock("next/navigation", () => ({ usePathname: () => path, useRouter: () => ({ replace: vi.fn(), push: vi.fn() }), useSearchParams: () => new URLSearchParams() }));
vi.mock("@/components/app/use-now", () => ({ useNow: () => recorded.recordedAt }));
vi.mock("@/components/app/company", async (original) => ({ ...(await original<object>()), useOptionalCompany: () => ({ supervisor: true }), useCompany: () => ({ companyId: "company_test", timezone: "America/Chicago", role: "owner", supervisor: path.startsWith("/app") ? true : undefined }) }));
afterEach(() => {
  data = {};
  asked.clear();
  path = "/app/buildings";
});
const html = (node: React.ReactElement) => renderToStaticMarkup(node);
const workspace = () => html(<SupervisorWorkspace companyId={"company_test" as Id<"companies">} userId="u" businesses={[]} onSwitch={() => undefined} onSignOut={() => undefined} loading={<p>WAITING</p>} />);

/** The functions the backend opens to Supervisors, read from the list its own test holds. */
const OPEN = /const OPEN[^{]*\{([\s\S]*?)\n\};/;

describe("looking at one branch", () => {
  const calls: unknown[][] = [];
  const client = branchClient({ watchQuery: (...args: unknown[]) => calls.push(args), mutation: (...args: unknown[]) => calls.push(args), url: "x" } as never, "branch_1") as unknown as Record<string, (...args: unknown[]) => void>;
  it("adds the branch to every call that names a company, and to nothing else", () => {
    const ref = (name: string) => makeFunctionReference<"query">(name);
    client.watchQuery!(ref("customers:list"), { companyId: "c" }, { keep: true });
    client.mutation!(ref("customers:create"), { companyId: "c", name: "A" });
    client.watchQuery!(ref("companies:mine"), {});
    client.watchQuery!(ref("branches:list"), { companyId: "c" });
    client.watchQuery!(ref("teamSecurity:mine"), { companyId: "c" });
    expect(calls.map((row) => row[1])).toEqual([{ companyId: "c", viewBranchId: "branch_1" }, { companyId: "c", name: "A", viewBranchId: "branch_1" }, {}, { companyId: "c" }, { companyId: "c" }]);
    expect(calls[0]![2]).toEqual({ keep: true });
  });

  it("says nothing in a company with one branch", () => {
    data = { "branches:list": { ...recorded["branches:list"], branches: [], limited: false, sites: [] }, "branches:of": null, "branches:setup": { ...recorded["branches:setup"], open: false, branches: [], members: [] } };
    expect(html(<BranchSwitch />)).toBe("");
    expect(html(<BranchLine record={{ kind: "client", id: "x" }} />)).toBe("");
    expect(html(<BranchesPanel />)).toBe("");
    expect(roleOptions({ ...recorded["branches:setup"], open: false } as never).map((row) => row.value)).toEqual(["office", "manager"]);
  });

  it("tells a limited person what their access is", () => {
    data = { "branches:list": recorded.supervisor["branches:list"] };
    expect(html(<BranchSwitch />)).toContain("1 Main St, 2 Main St");
  });
});

describe("a Supervisor's workspace", () => {
  it("asks only for what the backend opens to them, on every page they have", async () => {
    const { readFileSync } = await import("node:fs");
    const body = OPEN.exec(readFileSync("convex/supervisors.test.ts", "utf8"))![1]!;
    const open = [...body.matchAll(/^\s+(\w+): \[([^\]]*)\]/gm)].flatMap(([, file, names]) => [...names!.matchAll(/"(\w+)"/g)].map(([, name]) => `${file}:${name}`));
    data = recorded.supervisor;
    for (const page of ["/app/buildings", `/app/clients/${recorded.customerId}/properties/${recorded.propertyId}`, "/app/clients/supplies"]) {
      path = page;
      const words = workspace();
      expect(words, page).not.toContain("WAITING");
      expect(words, page).not.toMatch(/\$\d|margin|invoice/i);
    }
    expect([...asked].filter((name) => !open.includes(name))).toEqual([]);
    expect(asked.size).toBeGreaterThan(6);
  });

  it("offers no page they don't have", () => {
    data = recorded.supervisor;
    path = `/app/clients/${recorded.customerId}/properties/${recorded.propertyId}`;
    const words = workspace();
    expect(words).toContain("Regular crew");
    expect(words).not.toMatch(/Open the visit|Open the case|Open the contract|href="\/app\/(agents|settings|approvals|chat)/);
    path = "/app/settings/people";
    expect(workspace()).toBe("<p>WAITING</p>");
  });
});
