import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { activePartner, appliedPartner, busyOverview, emptyOverview, newcomer, readyPartner, unpublished } from "../../../../tests/fixtures/referrals";

const mutate = vi.fn(async () => undefined);
vi.mock("convex/react", () => ({ useQuery: () => undefined, useMutation: () => mutate, useAction: () => mutate }));
vi.mock("next/navigation", () => ({ usePathname: () => "/app/referrals", useRouter: () => ({ replace: () => undefined }), useSearchParams: () => new URLSearchParams() }));

const { ReferEarnView, payoutReadiness, referralStages } = await import("./refer-earn");
const { invitationAllowed, readSeen } = await import("./invitation");

const render = (me: Parameters<typeof ReferEarnView>[0]["me"], overview: Parameters<typeof ReferEarnView>[0]["overview"] = undefined) =>
  renderToStaticMarkup(<ReferEarnView me={me} overview={overview} linkOrigin="https://partners.example.test" termsHref="/terms" portalHref="/dashboard" />);

describe("Refer & earn", () => {
  it("introduces the program with the published terms and the approved headline", () => {
    const html = render(newcomer);
    expect(html).toContain("Know another cleaning owner who could use an AI team?");
    expect(html).toContain("Get my referral link");
    expect(html).toContain("Earn 25% of what a business you refer pays for its first 3 paid plan invoices");
  });

  it("offers nothing while the terms are unpublished", () => {
    const html = render(unpublished);
    expect(html).not.toMatch(/25%|\b3 paid/);
    expect(html).toContain("been published yet, so there");
    expect(html).toMatch(/<button[^>]*disabled[^>]*>Get my referral link/);
  });

  it("shows the partner's own link on the partners host, the four balances and no referrals yet", () => {
    const html = render(activePartner, emptyOverview);
    expect(html).toContain("partners.example.test/r/dana-3f2a");
    for (const label of ["Pending", "Available", "Processing", "Paid"]) expect(html).toContain(label);
    expect(html).toContain("No referrals yet");
    expect(html).toContain("Setup required");
    expect(mutate).not.toHaveBeenCalled();
  });

  it("offers an application, not a link, to someone who isn't a paying customer's Owner", () => {
    const html = render({ ...newcomer, customer: false });
    expect(html).toContain("Apply for a referral link");
    expect(html).not.toContain("Get my referral link");
  });

  it("explains an application that is waiting and hides the link", () => {
    const html = render(appliedPartner, emptyOverview);
    expect(html).toContain("application is with the Selestial team");
    expect(html).not.toContain("/r/dana-3f2a");
  });

  it("shows each referral's verified progress and keeps a Stripe transfer distinct from a bank payment", () => {
    const html = render(readyPartner, busyOverview);
    expect(html).toContain("Your referral subscribed. Their commission is completing its holding period.");
    expect(html).toContain("Already a Selestial customer.");
    expect(html).toContain("Sent to Stripe");
    expect(html).not.toContain("Paid to bank");
  });
});

describe("Refer & earn rules", () => {
  it("names one payout state and next action", () => {
    const p = (extra: object) => ({ ...(activePartner.partner as object), ...extra }) as never;
    const rules = newcomer.rules;
    expect(payoutReadiness(p({}), rules).key).toBe("setup");
    expect(payoutReadiness(p({ hasPayoutAccount: true, payoutDetailsSubmitted: true }), rules).key).toBe("pending");
    expect(payoutReadiness(p({ hasPayoutAccount: true, payoutProblem: "Bank account needed" }), rules)).toMatchObject({ key: "action", action: "Update payout details" });
    expect(payoutReadiness(p({ payoutsEnabled: true }), rules).key).toBe("ready");
    expect(payoutReadiness(p({ country: "CA" }), rules).key).toBe("unavailable");
    expect(payoutReadiness(p({}), null).key).toBe("unavailable");
  });

  it("a referral with no payment is only Joined; one with a held commission is in its holding period", () => {
    const [held, , joined] = busyOverview.referrals;
    expect(referralStages(joined, busyOverview.commissions).stages.find((s) => s.state === "now")?.label).toBe("Subscribed");
    expect(referralStages(held, busyOverview.commissions).stages.find((s) => s.state === "now")?.label).toBe("Holding period");
  });

  it("a referral that subscribed with no commission yet says so, not that they only created an account", () => {
    const [held] = busyOverview.referrals;
    const subscribed = { ...held, id: "no-commission-yet" as typeof held.id, status: "subscribed" as const };
    expect(referralStages(subscribed, busyOverview.commissions).summary).toBe("They subscribed. Commission is recorded once their first plan invoice is paid.");
  });

  it("the home invitation keeps quiet for 30 days after a dismissal and stops after the third", () => {
    const now = Date.UTC(2027, 0, 1);
    expect(invitationAllowed(readSeen(null), now)).toBe(true);
    expect(invitationAllowed({ at: now - 10 * 86_400_000, count: 1 }, now)).toBe(false);
    expect(invitationAllowed({ at: now - 31 * 86_400_000, count: 1 }, now)).toBe(true);
    expect(invitationAllowed({ at: now - 400 * 86_400_000, count: 3 }, now)).toBe(false);
    expect(readSeen("not json")).toEqual({ at: 0, count: 0 });
  });
});
