import { writeFileSync } from "node:fs";

import { getFunctionName } from "convex/server";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { CompanyProvider } from "@/components/app/company";

const data: Record<string, unknown> = {};
vi.mock("convex/react", () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => (args === "skip" ? undefined : data[getFunctionName(ref)]),
  useMutation: () => async () => undefined,
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/app/agents/recruiter/setup", useRouter: () => ({ replace: () => undefined, push: () => undefined }), useSearchParams: () => new URLSearchParams() }));
vi.mock("@/components/app/chat/chat-context", () => ({ useChat: () => ({ page: null, offered: [], offer: () => () => undefined }), useOfferChatContext: () => undefined }));

const { RolePreview } = await import("./role-preview");
const { ApplicationPreview } = await import("./application-preview");
const { MessagesPreview } = await import("./messages-preview");
const { ControlsPreview } = await import("./controls-preview");
const { BriefPreview } = await import("./brief-preview");
const { GuidedQuestion, nextStep } = await import("./guided");
const { setupFixture, workspaceFixture } = await import("./fixtures");
const { availabilityWords } = await import("./role-preview");

const wrap = (node: React.ReactNode, name?: string) => {
  const html = renderToStaticMarkup(<CompanyProvider company={{ companyId: "c" as never, name: "Alpha Cleaning", timezone: "America/Chicago", role: "owner" }}>{node}</CompanyProvider>);
  // With VISUAL_OUT set, each screen is written out so it can be looked at with the built styles.
  if (name && process.env.VISUAL_OUT) writeFileSync(`${process.env.VISUAL_OUT}/${name}.html`, html);
  return html;
};
const noop = () => undefined;

describe("setup workspace previews", () => {
  it("the role keeps supplied, imported, suggested and missing apart, and never invents a value", () => {
    const html = wrap(<RolePreview setup={setupFixture()} owner ask={noop} />, "setup-role");
    expect(html).toContain("Your answer");
    expect(html).toContain("Company profile");
    expect(html).toContain("Imported");
    expect(html).toContain("Suggestion");
    expect(html).toContain("Needs your input");
    expect(html).toContain("Use this");
    expect(html).toContain("Needs information");
    expect(html).not.toContain("$");
  });

  it("the application shows what an applicant sees, labeled as a preview, with conflicts surfaced", () => {
    const setup = setupFixture();
    setup.application!.conflicts = ['"Can work Saturday" can\'t be checked any more: the application no longer asks "Days available".'];
    const html = wrap(<ApplicationPreview setup={setup} ask={noop} goTab={noop} />, "setup-application");
    expect(html).toContain("Preview only");
    expect(html).toContain("Can you work Saturdays?");
    expect(html).toContain("A screening requirement can&#x27;t be checked");
    expect(html).toContain("Desktop");
    expect(html).toContain("Mobile");
    expect(html).toContain("not published yet");
  });

  it("messages show variables by name, a labeled sample, and what is sent when", () => {
    const html = wrap(<MessagesPreview setup={setupFixture()} owner ask={noop} />, "setup-messages");
    expect(html).toContain("Jordan Sample");
    expect(html).toContain("Nothing here has been sent");
    expect(html).toContain("Ask me first: nothing is sent until you approve it");
    expect(html).not.toContain("{first_name}");
    expect(html).not.toContain("{link}");
  });

  it("controls offer only the modes an action supports, and keep fixed-requirement declines separate", () => {
    const html = wrap(<ControlsPreview setup={setupFixture()} owner />, "setup-controls");
    const offer = html.slice(html.indexOf("Send a hiring offer"), html.indexOf("Hiring offers are the one exception"));
    expect(offer).toContain("Ask me first");
    expect(offer).not.toContain("Act automatically");
    expect(html).toContain("Declining on a fixed requirement");
    expect(html).toContain("Hiring offers are the one exception");
  });

  it("the brief says what is blocked and why, offers distinct actions, and never calls a draft published", () => {
    const html = wrap(<BriefPreview setup={setupFixture()} owner goTab={noop} ask={noop} />, "setup-brief");
    for (const word of ["Publish application", "Connect Gmail", "Enable approved follow-ups", "Preview application", "Drafts saved", "Based on", "Choose contractor or employee."]) expect(html).toContain(word);
    expect(html).toContain("Pay isn&#x27;t set");
    expect(html).not.toContain("Your application is ready. Share the link");
  });

  it("after publishing with no applicants it says so and offers a working link", () => {
    const setup = setupFixture({ link: { url: "https://selestial.test/apply/alpha/residential-cleaner", why: null } });
    setup.role!.status = "open";
    setup.readiness.canPublish = false;
    const html = wrap(<BriefPreview setup={setup} owner goTab={noop} ask={noop} />);
    expect(html).toContain("Your application is ready. Share the link where you&#x27;re hiring.");
    expect(html).toContain("Copy link");
    expect(html).toContain("https://selestial.test/apply/alpha/residential-cleaner");
  });

  it("the next question follows what the role lacks, and 'decide later' moves on", () => {
    expect(nextStep(null, new Set())).toBe("kind");
    expect(nextStep(setupFixture(), new Set())).toBe("headcount");
    expect(nextStep(setupFixture(), new Set(["headcount"]))).toBe("responsibilities");
    expect(nextStep(setupFixture(), new Set(["headcount", "responsibilities"]))).toBe("pay");
    expect(nextStep(setupFixture(), new Set(["headcount", "responsibilities", "pay"]))).toBeNull();
    const open = setupFixture();
    open.role!.status = "open";
    expect(nextStep(open, new Set())).toBeNull();
  });

  it("questions use cards, a labeled suggestion and an honest 'decide later'", () => {
    const known = workspaceFixture(null).known;
    const kind = wrap(<GuidedQuestion step="kind" setup={null} known={known} skip={noop} owner />);
    for (const word of ["Residential cleaner", "Commercial or office cleaner", "STR turnover cleaner", "Another role", "What kind of cleaner do you need?"]) expect(kind).toContain(word);
    const place = wrap(<GuidedQuestion step="location" setup={setupFixture()} known={known} skip={noop} owner />);
    expect(place).toContain("I have your company name and service area");
    expect(place).toContain("Decide later");
    expect(place).toContain("You&#x27;ll need this before you can publish.");
    const who = wrap(<GuidedQuestion step="headcount" setup={setupFixture()} known={known} skip={noop} owner />);
    expect(who).toContain("Help me decide");
    // Engagement is two choice cards that say how each is paid, not a bare dropdown.
    expect(who).toContain("Paid a share of each job");
    expect(who).not.toContain("<select");
    const pay = wrap(<GuidedQuestion step="pay" setup={setupFixture()} known={known} skip={noop} owner />);
    expect(pay).toContain("Choose contractor or employee first");
    expect(pay).toContain("No offer can go out until you approve pay");
  });

  it("availability chips become plain words", () => {
    expect(availabilityWords(["Saturday", "Sunday"])).toBe("Weekends only");
    expect(availabilityWords(["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"])).toBe("Weekdays");
    expect(availabilityWords(["Tuesday", "Saturday"])).toBe("Tuesday, Saturday");
    expect(availabilityWords([])).toBe("");
  });
});
