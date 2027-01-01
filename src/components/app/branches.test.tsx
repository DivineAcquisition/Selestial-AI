/** Looking at one branch, and a Supervisor's workspace, from what the test backend answered (tests/fixtures/branchScreens.json). */
import { getFunctionName, makeFunctionReference } from "convex/server";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import recorded from "../../../tests/fixtures/branchScreens.json";
import type { Id } from "../../../convex/_generated/dataModel";
import { branchClient } from "@/lib/app/branch-view";
import { BranchLine, BranchSwitch } from "./branch-switch";
import { PARTS } from "./buildings/doors";
import { BranchesPanel, roleOptions } from "./settings/branches";
import { SupervisorWorkspace } from "./supervisor";

type Ref = Parameters<typeof getFunctionName>[0];
let data: Record<string, unknown> = {};
const asked = new Set<string>();
let path = "/app/buildings";
let search = "";
const answer = (ref: Ref, args?: unknown) => {
  if (args === "skip") return undefined;
  asked.add(getFunctionName(ref));
  return data[getFunctionName(ref)];
};
vi.mock("convex/react", () => ({ useQuery: (ref: Ref, args?: unknown) => answer(ref, args), useQueries: (reads: Record<string, { query: Ref; args: unknown }>) => Object.fromEntries(Object.entries(reads).map(([key, { query, args }]) => [key, answer(query, args)])), useMutation: () => vi.fn(), useAction: () => vi.fn(), useConvex: () => ({}), ConvexProvider: ({ children }: { children: React.ReactNode }) => children }));
vi.mock("@/lib/app/stable-query", () => ({ useStableQuery: (ref: Ref, args?: unknown) => answer(ref, args) }));
vi.mock("next/navigation", () => ({ usePathname: () => path, useRouter: () => ({ replace: vi.fn(), push: vi.fn() }), useSearchParams: () => new URLSearchParams(search) }));
vi.mock("@/components/app/use-now", () => ({ useNow: () => recorded.recordedAt }));
vi.mock("@/components/app/company", async (original) => ({ ...(await original<object>()), useOptionalCompany: () => ({ supervisor: true }), useCompany: () => ({ companyId: "company_test", timezone: "America/Chicago", role: "owner", supervisor: path.startsWith("/app") ? true : undefined }) }));
afterEach(() => {
  data = {};
  asked.clear();
  path = "/app/buildings";
  search = "";
});
const html = (node: React.ReactElement) => renderToStaticMarkup(node);
const workspace = () => html(<SupervisorWorkspace companyId={"company_test" as Id<"companies">} userId="u" businesses={[]} onSwitch={() => undefined} onSignOut={() => undefined} loading={<p>WAITING</p>} />);

/** Every page a Supervisor has: the buildings, one building with each of its parts, one shift, and supplies. */
const PAGES: [string, string][] = [
  ...["", "view=list", "view=week"].map((query): [string, string] => ["/app/buildings", query]),
  ...["", ...PARTS.map((part) => `part=${part}`), `part=shifts&shift=${recorded.jobId}`].map((query): [string, string] => [`/app/clients/${recorded.customerId}/properties/${recorded.propertyId}`, query]),
  ["/app/clients/supplies", ""],
];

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
    for (const [page, query] of PAGES) {
      [path, search] = [page, query];
      const words = workspace();
      expect(words, `${page}?${query}`).not.toContain("WAITING");
      expect(words, `${page}?${query}`).not.toMatch(/\$\d|margin|invoice/i);
    }
    expect([...asked].filter((name) => !open.includes(name))).toEqual([]);
    expect(asked.size).toBeGreaterThan(6);
  });

  it("offers no page they don't have", () => {
    data = recorded.supervisor;
    for (const [page, query] of PAGES) {
      [path, search] = [page, query];
      expect(workspace(), `${page}?${query}`).not.toMatch(/Open the visit|Move the visit|Book a visit|Open the case|Open the contract|Open the client|href="\/app\/(agents|settings|approvals|chat|cleaners)/);
    }
    search = "part=crew";
    path = `/app/clients/${recorded.customerId}/properties/${recorded.propertyId}`;
    expect(workspace()).toContain("Dispatch asks Ana first.");
    path = "/app/settings/people";
    expect(workspace()).toBe("<p>WAITING</p>");
  });
});
