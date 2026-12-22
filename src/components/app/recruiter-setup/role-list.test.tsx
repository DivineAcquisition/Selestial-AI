import { getFunctionName } from "convex/server";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { CompanyProvider } from "@/components/app/company";

const data: Record<string, unknown> = {};
vi.mock("convex/react", () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => (args === "skip" ? undefined : data[getFunctionName(ref)]),
  useMutation: () => async () => undefined,
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/app/agents/recruiter/hiring-setup", useRouter: () => ({ replace: () => undefined, push: () => undefined }), useSearchParams: () => new URLSearchParams() }));

const { RoleList } = await import("./role-list");

const role = (over: Record<string, unknown>) => ({
  key: "evening",
  needId: "n1",
  title: "Evening Office Cleaner",
  status: "draft",
  engagement: "contractor",
  openings: 3,
  schedule: "Monday to Friday, evenings, after business hours",
  payBasis: "paid a set amount per job",
  link: { url: null, why: "A draft: publish it to open the application." },
  agreement: { id: "a1", docType: "contractor_agreement", title: "Independent Contractor Agreement: Evening Office Cleaner", workflow: "draft" },
  editable: true,
  definition: { key: "evening", title: "Evening Office Cleaner", engagement: "contractor", openings: 3, serviceTypes: ["commercial"], location: "Austin, TX", days: [0, 1, 2, 3, 4], shift: "evening", payBasis: "per_job", requirements: [] },
  ...over,
});

const render = (who: "owner" | "manager") =>
  renderToStaticMarkup(
    <CompanyProvider company={{ companyId: "c" as never, name: "Bright Homes", timezone: "America/Chicago", role: who }}>
      <RoleList />
    </CompanyProvider>,
  );

describe("role list", () => {
  it("shows each role with its own application state and agreement, and edits drafts with the right kind of control", () => {
    data["recruiterRoles:list"] = {
      revision: 2,
      owner: true,
      roles: [
        role({}),
        role({ key: "daytime", needId: "n2", title: "House Cleaner", status: "open", engagement: "employee", openings: 1, schedule: "Monday to Friday, daytime", link: { url: "https://app.example/apply/bright-homes/house-cleaner", why: null }, agreement: { id: "a2", docType: "employee_offer", title: "Employee Offer Letter: House Cleaner", workflow: "draft" }, editable: false }),
      ],
      notice: { state: "failed", problem: "The email provider refused it.", canRetry: true, attempt: 0 },
    };
    const html = render("owner");
    // Each role says what it is and where its application stands; only a live one shows a link.
    expect(html).toContain("3 contractors");
    expect(html).toContain("1 employee");
    expect(html).toContain("https://app.example/apply/bright-homes/house-cleaner");
    expect(html).toContain("A draft: publish it to open the application.");
    expect(html).toContain("Contractor agreement");
    expect(html).toContain("Offer letter");
    expect(html).toContain("Review and publish this role");
    // Exclusive choices are single-select radios; days and kinds of cleaning are multi-select.
    expect(html).toContain("Employee or contractor");
    expect(html).toContain('type="radio"');
    expect(html).toContain('aria-label="Days"');
    expect(html).toContain('aria-label="Kinds of cleaning"');
    expect(html).toContain(`inputMode="numeric"`);
    // The published role is listed, not offered for editing.
    expect(html.match(/>Role \d+<\/legend>/g)?.length).toBe(1);
    // It keeps its place in the list above: the draft listed first is Role 1, whatever is published after it.
    expect(html).toContain(">Role 1</legend>");
    // A failed email can be sent again by the Owner; no pay amount appears anywhere.
    expect(html).toContain("Send the email again");
    expect(html).toContain("The email provider refused it.");
    expect(html).not.toContain("$");
  });

  it("numbers a draft by its place in the list, after a published role listed before it", () => {
    data["recruiterRoles:list"] = {
      revision: 3,
      owner: true,
      roles: [
        role({ key: "daytime", needId: "n2", title: "House Cleaner", status: "open", editable: false, definition: { ...role({}).definition, key: "daytime", title: "House Cleaner" } }),
        role({}),
      ],
      notice: { state: "not_sent_yet", problem: null, canRetry: false, attempt: 0 },
    };
    const html = render("owner");
    expect(html).toContain(">Role 2</legend>");
    expect(html).not.toContain(">Role 1</legend>");
  });

  it("is read-only for a Manager", () => {
    data["recruiterRoles:list"] = { revision: 1, owner: false, roles: [role({ payBasis: null, definition: { ...role({}).definition, payBasis: null } })], notice: { state: "failed", problem: null, canRetry: true, attempt: 0 } };
    const html = render("manager");
    expect(html).toContain("The Owner sets up roles.");
    expect(html).not.toMatch(/>Role \d+<\/legend>/);
    expect(html).not.toContain("Send the email again");
    expect(html).not.toContain("Review and publish this role");
  });
});
