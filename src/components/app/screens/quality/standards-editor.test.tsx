/**
 * The standards editor for a service standard: each requirement it inherits from the company default is listed
 * with where it comes from and a way to customize it here. Internal requirement ids are never shown, and nothing
 * says "unsaved" before anything changed.
 */
import { getFunctionName } from "convex/server";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { CompanyProvider } from "@/components/app/company";

const company = {
  id: "std-company",
  key: "company",
  level: "company",
  levelWords: "Company default",
  name: "Recurring home standard",
  status: "published",
  version: 3,
  requirements: [
    { id: "checklist-complete", kind: "checklist_completion", label: "Every checklist item is marked done", level: "required", phase: "completion", responsible: "crew" },
    { id: "after-photos", kind: "required_evidence", label: "At least 2 after photos", level: "required", phase: "completion", responsible: "crew", evidence: { photoKind: "after", minPhotos: 2 } },
  ],
};
const service = {
  id: "std-service",
  key: "service:Deep clean",
  level: "service",
  levelWords: "Service",
  name: "Deep clean standard",
  status: "draft",
  version: 1,
  requirements: [{ id: "after-photos", kind: "required_evidence", label: "At least 6 after photos", level: "required", phase: "completion", responsible: "crew", evidence: { photoKind: "after", minPhotos: 6 } }],
};

vi.mock("convex/react", () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) =>
    args === "skip" || getFunctionName(ref) !== "quality:standard" ? undefined : (args as { standardId: string }).standardId === "std-company" ? company : service,
  useMutation: () => async () => undefined,
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/app/agents/quality", useRouter: () => ({ replace: () => undefined, push: () => undefined }), useSearchParams: () => new URLSearchParams() }));

const { StandardEditor } = await import("./standards");

const render = (role: "owner" | "manager") =>
  renderToStaticMarkup(
    <CompanyProvider company={{ companyId: "c" as never, name: "Brightside Cleaning Co.", timezone: "America/Chicago", role }}>
      <StandardEditor standardId={"std-service" as never} parentId={"std-company" as never} onDone={() => undefined} />
    </CompanyProvider>,
  );

describe("Quality standards editor, for a service standard", () => {
  const page = render("owner");

  it("lists what it inherits from the company default, and which one is customized here", () => {
    expect(page).toContain("From the company default");
    expect(page).toContain("Recurring home standard v3");
    expect(page).toContain("Every checklist item is marked done");
    expect(page).toContain("From company settings");
    expect(page).toContain("Customized here");
    expect(page).toContain("At least 6 after photos");
  });

  it("never shows internal requirement ids", () => {
    const text = page.replace(/<[^>]+>/g, " ");
    for (const id of ["checklist-complete", "after-photos"]) expect(text).not.toContain(id);
  });

  it("says nothing is unsaved and shows no change review before an edit; Save is off", () => {
    expect(page).not.toContain("You have unsaved changes.");
    expect(page).not.toContain("Saving this sends nothing");
    expect(page).toMatch(/<button[^>]*disabled=""[^>]*>(?:(?!<\/button>).)*Save draft/);
  });

  it("only the Owner publishes", () => {
    expect(page).toContain(">Publish<");
    expect(render("manager")).toContain("The Owner publishes.");
  });
});
