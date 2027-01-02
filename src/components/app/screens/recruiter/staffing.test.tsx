import { getFunctionName } from "convex/server";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { CompanyProvider } from "@/components/app/company";

const T = Date.UTC(2027, 2, 1, 16);
const data: Record<string, unknown> = {};
vi.mock("convex/react", () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => (args === "skip" ? undefined : data[getFunctionName(ref)]),
  useMutation: () => async () => undefined,
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/app/agents/recruiter/staffing", useRouter: () => ({ replace: () => undefined }), useSearchParams: () => new URLSearchParams("task=t1") }));
vi.mock("@/components/app/use-now", () => ({ useNow: () => T }));

const { StaffingRequestsScreen } = await import("./staffing");
const render = (role: "owner" | "office" = "owner") => renderToStaticMarkup(<CompanyProvider company={{ companyId: "c" as never, name: "Alpha", timezone: "America/Chicago", role }}><StaffingRequestsScreen /></CompanyProvider>);

describe("staffing requests", () => {
  it("says plainly when Dispatch hasn't asked for anything", () => {
    data["recruiter:staffingRequests"] = [];
    expect(render()).toContain("No staffing requests right now");
  });
  it("shows who is in the pipeline, what each still needs, and who was already asked", () => {
    data["recruiter:staffingRequests"] = [{ taskId: "t1", kind: "urgent_hire", title: "Urgent hire: Tuesday visit", what: null, dueAt: T + 3_600_000 }];
    data["recruiter:urgentRequest"] = {
      title: "Urgent hire: Tuesday visit", kind: "urgent_hire", status: "needs_decision", what: "Nobody can cover this visit.", dueAt: T + 3_600_000, postalCode: "78701",
      outreach: { a2: "pending", a3: "approved" },
      candidates: [
        { applicationId: "a1", name: "Maria Lopez", role: "House Cleaner", stage: "screening", coversArea: true, qualificationGaps: [], readinessGaps: ["Not hired: the application is at \"screening\"."] },
        { applicationId: "a2", name: "Lee Wong", role: "House Cleaner", stage: "invited", coversArea: null, qualificationGaps: ["Has not submitted the application."], readinessGaps: [] },
        { applicationId: "a3", name: "Ana Ruiz", role: "House Cleaner", stage: "interview", coversArea: false, qualificationGaps: [], readinessGaps: [] },
      ],
    };
    const html = render();
    for (const word of ["Urgent hire: Tuesday visit", "Visit in 78701", "Maria Lopez", "Works in 78701", "Not hired", "Lee Wong", "Waiting for approval", "Has not submitted the application.", "about availability", "Nothing is sent until someone approves it", "never opens a role or changes pay"]) expect(html).toContain(word);
    // One request asks a person once: only Maria can still be picked.
    const picks = html.match(/<input[^>]*type="checkbox"[^>]*>/g)!;
    expect(picks.map((box) => box.includes("disabled=\"\""))).toEqual([false, true, true]);
  });
  it("tells an Office member who answers these", () => {
    expect(render("office")).toContain("Owners and Managers answer staffing requests.");
  });
});
