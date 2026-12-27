/** Expand's commercial screens from what the test backend answered (tests/fixtures/expandScreens.json): hidden until released, and honest about what isn't known. */
import { getFunctionName } from "convex/server";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import recorded from "../../../../tests/fixtures/expandScreens.json";
import type { Id } from "../../../../convex/_generated/dataModel";
import { countWords } from "../../../../convex/lib/commercial/units";
import { ContractCommitments } from "../sales/contract-commitments";
import { FacilityPage } from "../../public/facility-page";
import { PortalAccess } from "./portal-access";
import { PortfolioScreen } from "./portfolio";
import { SiteSupplies, SuppliesScreen } from "./supplies";

type Ref = Parameters<typeof getFunctionName>[0];
let data: Record<string, unknown> = {};
const answer = (ref: Ref, args?: unknown) => (args === "skip" ? undefined : data[getFunctionName(ref)]);
vi.mock("convex/react", () => ({
  useQuery: (ref: Ref, args?: unknown) => answer(ref, args),
  useQueries: (queries: Record<string, { query: Ref; args: { siteKey: string } }>) => Object.fromEntries(Object.entries(queries).map(([key, { query, args }]) => [key, data[`${getFunctionName(query)}:${args.siteKey}`]])),
  useMutation: () => vi.fn(),
  useAction: () => vi.fn(),
}));
vi.mock("@/components/app/company", () => ({ useCompany: () => ({ companyId: "company_test", timezone: "America/Chicago" }) }));
vi.mock("@/components/app/use-now", () => ({ useNow: () => recorded.recordedAt }));
afterEach(() => {
  data = {};
});

const contractId = recorded.contractId as Id<"serviceContracts">;
const propertyId = recorded.propertyId as Id<"properties">;
const customerId = recorded.customerId as Id<"customers">;
const hidden = { allowed: false, unreleased: true, why: "Site supplies, equipment and work orders is not available yet." };
const html = (node: React.ReactElement) => renderToStaticMarkup(node);

describe("before release", () => {
  it("draws nothing on a site, a client or a contract, and says so on its own page", () => {
    data = { "commercialSupplies:overview": hidden, "commercialPortal:forClient": hidden, "commercialCommitments:forContract": hidden, "commercialPortfolio:sites": hidden };
    expect(html(<SiteSupplies propertyId={propertyId} />)).toBe("");
    expect(html(<PortalAccess customerId={customerId} />)).toBe("");
    expect(html(<ContractCommitments contractId={contractId} />)).toBe("");
    for (const page of [html(<SuppliesScreen />), html(<PortfolioScreen />)]) {
      expect(page).toContain("not available yet");
      expect(page).not.toMatch(/\$|699|waitlist/i);
    }
  });
});

describe("the portfolio", () => {
  it("says a margin isn't known instead of showing one, and leaves a site that failed out of the totals", () => {
    data = { ...recorded };
    const whole = html(<PortfolioScreen />);
    expect(whole).toContain("Northwind Offices");
    expect(whole).toContain("Not known");
    data = { ...recorded, "commercialPortfolio:site:annex": new Error("Too many reads") };
    const part = html(<PortfolioScreen />);
    expect(part).toContain("1 site couldn&#x27;t be worked out");
    expect(part).toContain("1 of 2 sites not included");
    expect(part).not.toContain("Working out");
  });
});

describe("a contract's times", () => {
  it("shows each deadline's standing and says when no time was promised", () => {
    data = { ...recorded };
    const page = html(<ContractCommitments contractId={contractId} />);
    expect(page).toContain("Urgent requests: respond within 1 hour");
    expect(page).toContain("Overdue");
    expect(page).toContain("On time");
    data = { "commercialCommitments:forContract": { ...recorded["commercialCommitments:forContract"], owner: false, current: null, requests: [] } };
    const none = html(<ContractCommitments contractId={contractId} />);
    expect(none).toContain("nothing is called late");
    expect(none).not.toContain("<button");
  });
});

describe("the client's portal", () => {
  const view = recorded["commercialPortalPublic:view"];
  it("draws only the sections it was given", () => {
    data = { "commercialPortalPublic:view": view };
    const all = html(<FacilityPage token="visual.sig" />);
    for (const title of ["Coming visits", "Completed visits", "Monthly reports", "Invoices", "Agreements", "What you asked for"]) expect(all).toContain(title);
    data = { "commercialPortalPublic:view": { ...view, reports: null, invoices: null, agreements: null, requests: null } };
    const less = html(<FacilityPage token="visual.sig" />);
    expect(less).toContain("Coming visits");
    expect(less).not.toMatch(/Invoices|Agreements|Monthly reports|What you asked for|<textarea/);
  });
  it("shows nothing of the client on a link that was ended, expired or changed", () => {
    data = { "commercialPortalPublic:view": { state: "closed", why: "expired", brand: view.brand } };
    const closed = html(<FacilityPage token="visual.sig" />);
    expect(closed).toContain("This link has expired");
    expect(closed).not.toMatch(/Northwind|Kim/);
    data = { "commercialPortalPublic:view": null };
    expect(html(<FacilityPage token="visual.sig" />)).toContain("This link doesn&#x27;t work");
  });
});

it("says an amount the way people do", () => {
  expect([countWords(1, "case"), countWords(7, "case"), countWords(2, "box"), countWords(0.5, "gallon"), countWords(3, "rolls")]).toEqual(["1 case", "7 cases", "2 boxes", "0.5 gallons", "3 rolls"]);
});
