import { getFunctionName } from "convex/server";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { CompanyProvider } from "@/components/app/company";

const data: Record<string, unknown> = { "hiringNeeds:list": [{ _id: "n1", title: "House Cleaner", status: "open" }] };
vi.mock("convex/react", () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => (args === "skip" ? undefined : data[getFunctionName(ref)]),
  useMutation: () => async () => undefined,
  useConvex: () => ({ query: async () => null }),
}));

const { ContactFix, RoleFix, MoreActions } = await import("./applicant-actions");

const base = { applicationId: "a1" as never, applicantId: "p1" as never, source: "indeed", stage: "contact_needed", role: "House Cleaner", roleSeen: null, contact: { status: "relay_unverified", words: "Only the job board's forwarding address is known.", address: "x@indeedemail.com", bounced: false }, contactEvidence: [{ address: "x@indeedemail.com", kind: "relay" }], completion: { submittedAt: null } };
const render = (node: React.ReactNode, role: "owner" | "manager" = "owner") => renderToStaticMarkup(<CompanyProvider company={{ companyId: "c" as never, name: "Alpha", timezone: "America/Chicago", role }}>{node}</CompanyProvider>);

describe("applicant actions", () => {
  it("asks for the applicant's own address and lets the Owner confirm the job board's forwarding", () => {
    const html = render(<ContactFix detail={base} />);
    expect(html).toContain("Recruiter needs a way to reach this person");
    expect(html).toContain("Use this address");
    expect(html).toContain("Indeed&#x27;s forwarding reaches applicants");
    expect(render(<ContactFix detail={base} />, "manager")).toContain("An Owner can confirm");
  });
  it("shows nothing when Recruiter can already write to them", () => {
    expect(render(<ContactFix detail={{ ...base, contact: { ...base.contact, status: "direct" } }} />)).toBe("");
  });
  it("asks which role an unmatched application is for", () => {
    const html = render(<RoleFix detail={{ ...base, role: null, roleSeen: "Window Washer" }} />);
    expect(html).toContain("Which role is this for?");
    expect(html).toContain("Window Washer");
    expect(render(<RoleFix detail={base} />)).toBe("");
  });
  it("keeps the less common steps together, with the link that fits the stage", () => {
    const html = render(<MoreActions detail={{ ...base, stage: "invited" }} doNotContact={false} />);
    for (const word of ["Copy their application link", "They withdrew", "They asked not to be contacted"]) expect(html).toContain(word);
    expect(render(<MoreActions detail={{ ...base, stage: "closed" }} doNotContact />)).toContain("Remove their personal details");
  });
});
