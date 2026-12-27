/** The contract's money and the client's copy of a fixed fee, from what the test backend answered (tests/fixtures/contractScreens.json). */
import { renderToStaticMarkup } from "react-dom/server";
import { getFunctionName } from "convex/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import recorded from "../../../../tests/fixtures/contractScreens.json";
import type { Id } from "../../../../convex/_generated/dataModel";
import { ProposalDocument, type ProposalDoc } from "../../public/proposal-document";
import { SiteInspections } from "../clients/inspections";
import { ContractMoney } from "./contract-money";
import { ContractRenewal } from "./contract-renewal";

let data: Record<string, unknown> = {};
const answer = (ref: Parameters<typeof getFunctionName>[0]) => data[getFunctionName(ref)];
vi.mock("convex/react", () => ({ useQuery: (ref: Parameters<typeof getFunctionName>[0]) => answer(ref), useMutation: () => vi.fn(), useAction: () => vi.fn() }));
vi.mock("@/lib/app/stable-query", () => ({ useStableQuery: (ref: Parameters<typeof getFunctionName>[0]) => answer(ref) }));
vi.mock("@/components/app/company", () => ({ useCompany: () => ({ companyId: "company_test", timezone: "America/Chicago" }) }));
vi.mock("@/components/app/use-now", () => ({ useNow: () => Date.UTC(2027, 3, 3, 15) }));
afterEach(() => {
  data = {};
});
const contractId = recorded.contractId as Id<"serviceContracts">;
const month = recorded["commercialBilling:month"];
const site = month.sites[0]!;

describe("a contract's money", () => {
  it("shows what isn't recorded as not known, never as $0, and gives no margin from part of the costs", () => {
    data = { "commercialBilling:month": month };
    const html = renderToStaticMarkup(<ContractMoney contractId={contractId} />);
    expect(html).toContain("No margin yet");
    expect(html).toContain("No supplies or other costs are recorded for this site this month.");
    expect(html.match(/Not known/g)).toHaveLength(2);
    expect(html).toContain("Draft, waiting for you");
    expect(html).not.toContain("% margin:");
  });

  it("says pending for a site of an undivided fee", () => {
    const money = { pending: true, scheduledCents: null, earnedCents: null, draftedCents: null, invoicedCents: null, collectedCents: null };
    data = { "commercialBilling:month": { ...month, fee: { ...month.fee, split: null }, sites: [{ ...site, money }] } };
    const html = renderToStaticMarkup(<ContractMoney contractId={contractId} />);
    expect(html.match(/>Pending</g)).toHaveLength(4);
    expect(html).toContain("Divide it between sites");
  });

  it("gives the office the end date and none of the decisions", () => {
    data = { "commercialBilling:renewal": { ...recorded["commercialBilling:renewal"], canManage: false, members: [] } };
    const html = renderToStaticMarkup(<ContractRenewal contractId={contractId} />);
    expect(html).toContain("April 1, 2028");
    expect(html).not.toContain("<button");
  });

  it("lists what an inspection found, and lets the office read it only", () => {
    data = { "commercialInspections:forProperty": { ...recorded["commercialInspections:forProperty"], canManage: false } };
    const html = renderToStaticMarkup(<SiteInspections propertyId={recorded.propertyId as Id<"properties">} />);
    expect(html).toContain("Inspection due");
    expect(html).toContain("1 issue");
    expect(html).not.toContain("<button");
  });
});

describe("the client's copy of a fixed fee", () => {
  const content = recorded["proposals:setup"].content as unknown as ProposalDoc;
  const doc = (terms: Partial<ProposalDoc["terms"]> = {}) => renderToStaticMarkup(<ProposalDocument doc={{ ...content, terms: { ...content.terms, ...terms } }} company="Cobalt Cleaning" version={1} expiresAt={null} />);
  it("shows the fee and its rules, and no price for each visit", () => {
    const html = doc();
    expect(html).toContain("Monthly fee");
    expect(html).toContain("a fixed fee invoiced at the start of each month. A month with service for only part of it is billed by the day. Each invoice is due in 30 days.");
    expect(html).not.toMatch(/per visit|\$153\.85|for the visits actually done|estimated monthly/i);
  });
  it("doesn't put an amount on a site when one price covers them all", () => {
    expect(doc({ fixedFee: { cents: 360_000, split: null } })).toContain("in the monthly fee");
  });
});
