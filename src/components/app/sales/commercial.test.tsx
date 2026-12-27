/** The commercial screens, drawn from what the test backend answered (tests/fixtures/commercialScreens.json). */
import { renderToStaticMarkup } from "react-dom/server";
import { getFunctionName } from "convex/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import recorded from "../../../../tests/fixtures/commercialScreens.json";
import type { Id } from "../../../../convex/_generated/dataModel";
import { AssessPage } from "../../public/assess-page";
import { ProposalPage } from "../../public/proposal-page";
import { BidPanel } from "./bid-panel";
import { ContractPanel } from "./contract-panel";
import { WalkthroughPanel } from "./walkthrough-panel";

let data: Record<string, unknown> = {};
vi.mock("convex/react", () => ({ useQuery: (ref: Parameters<typeof getFunctionName>[0]) => data[getFunctionName(ref)], useMutation: () => vi.fn(), useAction: () => vi.fn() }));
vi.mock("@/components/app/company", () => ({ useOptionalCompany: () => null, useCompany: () => ({ companyId: "company_test" }) }));
afterEach(() => {
  data = {};
});

const bid = () => renderToStaticMarkup(<BidPanel draftId={recorded.draftId as Id<"salesDrafts">} siteKey="hq" visitsPerWeek={3} scope={[]} beforeApply={async () => 1} />);

describe("commercial screens", () => {
  it("shows both prices, what each leaves, and which one is on the proposal", () => {
    data = recorded.proposal;
    const html = bid();
    expect(html).toContain("$2,000 a month on the proposal");
    expect(html).toContain("30% margin on direct costs");
    expect(html).toContain("$2,145 a month");
    expect(html).toContain("30% margin after overhead too");
  });

  it("explains the plan instead of showing controls that would be refused", () => {
    data = { "commercialBids:list": { allowed: false, why: "Commercial bid estimates isn't part of the Launch plan.", bids: [] } };
    const html = bid();
    expect(html).toContain("isn&#x27;t part of the Launch plan");
    expect(html).toContain("Your proposal and its rate stay as they are.");
    expect(html).not.toContain("<button");
  });

  it("shows the client the scope and its days, and none of the company's numbers", () => {
    data = recorded.client;
    const html = renderToStaticMarkup(<ProposalPage token="t" />);
    expect(html).toContain("First Friday of each quarter");
    expect(html).toContain("Quoted separately");
    expect(html).toContain("Not included: Window exteriors.");
    expect(html).not.toMatch(/margin|overhead|\$1,248|Lobby doors/i);
  });

  it("shows each shift's tasks, the owed work and the change waiting for the Owner", () => {
    data = recorded.contract;
    const html = renderToStaticMarkup(<ContractPanel setupId={recorded.setupId as Id<"serviceSetups">} />);
    expect(html).toContain("Empty trash, Clean restrooms, Dust surfaces, Detail floors, Extract carpet");
    expect(html).toContain("The client asked for Fridays");
    expect(html).toContain("Q2 2027");
  });

  it("shows where each suggestion came from, and both answers when the notes disagree", () => {
    data = recorded.proposal;
    const html = renderToStaticMarkup(<WalkthroughPanel assessmentId={"a1" as Id<"assessments">} />);
    expect(html).toContain("From the notes: “About 40 desks upstairs”");
    expect(html.match(/Two answers found/g)).toHaveLength(2);
    expect(html).toContain("3 to check");
    expect(html).toContain("1 credit");
    data = { "commercialReading:view": { ...recorded.proposal["commercialReading:view"], allowed: false, why: "Commercial bid estimates isn't part of the Launch plan.", reading: null } };
    expect(renderToStaticMarkup(<WalkthroughPanel assessmentId={"a1" as Id<"assessments">} />)).toContain("You can still record every count yourself.");
  });

  it("asks the walkthrough for counts without requiring them", () => {
    data = recorded.walkthrough;
    const html = renderToStaticMarkup(<AssessPage token="t" />);
    expect(html).toContain("Toilets, urinals and sinks");
    expect(html).toContain("Optional. Leave out door codes and alarm codes.");
  });
});
