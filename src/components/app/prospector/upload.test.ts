import { describe, expect, it, vi } from "vitest";
vi.mock("convex/react", () => ({ useQuery: () => undefined, useMutation: () => vi.fn(), useAction: () => vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({ push: () => undefined, replace: () => undefined }), useSearchParams: () => new URLSearchParams() }));

const { rowsOf, skippedCsv } = await import("./upload");

describe("reading an uploaded list", () => {
  it("joins a contact's two name columns, and keeps the size range and the opt-out as written", () => {
    const { rows, problem } = rowsOf([["Company", "First Name", "Last Name", "Email", "# Employees", "Unsubscribed"], ["Harbor Dental", "Pat", "Lee", "pat@harbor.example", "11-50", "yes"], ["Cedar Law", "", "Diaz", "", "", ""]]);
    expect(problem).toBeNull();
    expect(rows).toEqual([{ name: "Harbor Dental", contactName: "Pat Lee", email: "pat@harbor.example", employees: "11-50", optedOut: "yes" }, { name: "Cedar Law", contactName: "Diaz" }]);
  });

  it("gives back the rows it left out, each with why, in columns it can read again and with nothing a spreadsheet would run", () => {
    const { rows } = rowsOf([["Company", "Email"], ["Harbor Dental", "pat@harbor.example"], ["=HYPERLINK(1)", "not-an-address"], ["Cedar, Law", ""]]);
    const csv = skippedCsv(rows, [{ row: 3, reason: "The email address isn't valid." }, { row: 4, reason: "Already one of your customers." }]);
    expect(csv.split("\n")).toEqual(["Business,Email,Why it was left out", "'=HYPERLINK(1),not-an-address,The email address isn't valid.", '"Cedar, Law",,Already one of your customers.']);
    expect(rowsOf([["Business", "Email", "Why it was left out"], ["Harbor Dental", "pat@harbor.example", "x"]]).rows).toEqual([{ name: "Harbor Dental", email: "pat@harbor.example" }]);
  });

  it("uses one full-name column when there is one", () => {
    expect(rowsOf([["Business name", "Contact name", "First name"], ["Quiet Offices", "Ana Reyes", "Ana"]]).rows).toEqual([{ name: "Quiet Offices", contactName: "Ana Reyes" }]);
  });
});
