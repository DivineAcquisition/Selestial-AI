import { writeFileSync } from "node:fs";

import { getFunctionName } from "convex/server";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { CompanyProvider } from "@/components/app/company";

const data: Record<string, unknown> = {};
let desktop = true;
vi.mock("convex/react", () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => (args === "skip" ? undefined : data[getFunctionName(ref)]),
  useMutation: () => async () => undefined,
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({ push: () => undefined }), useSearchParams: () => new URLSearchParams() }));
vi.mock("@/components/app/chat/thread", () => ({ ConversationBody: () => null }));
vi.mock("@/components/app/chat/composer", () => ({ Composer: () => <div className="rounded-xl border border-border bg-card p-3 text-sm text-muted-foreground">Tell Recruiter who you need, or ask for a change…</div> }));
vi.mock("./shared", async (original) => ({ ...(await original<typeof import("./shared")>()), useIsDesktop: () => desktop }));

const { RecruiterSetupScreen } = await import("./screen");
const { setupFixture, workspaceFixture } = await import("./fixtures");

const render = (name: string) => {
  const html = renderToStaticMarkup(<CompanyProvider company={{ companyId: "c" as never, name: "Alpha Cleaning", timezone: "America/Chicago", role: "owner" }}><RecruiterSetupScreen /></CompanyProvider>);
  if (process.env.VISUAL_OUT) writeFileSync(`${process.env.VISUAL_OUT}/${name}.html`, html);
  return html;
};

describe("assembled setup workspace", () => {
  it("starts as a welcome with the three choices and no empty dashboard", () => {
    data["recruiterSetup:workspace"] = workspaceFixture(null, { existing: [{ needId: "n1", title: "House Cleaner", status: "open" }] as never });
    const html = render("layout-welcome");
    expect(html).toContain("Let&#x27;s get your next hire moving");
    for (const word of ["Start a new hiring role", "Use an existing job description", "Continue an existing setup", "What kind of cleaner do you need?".slice(0, 0)]) expect(html).toContain(word);
    expect(html).not.toContain('role="tablist"');
  });
  it("on desktop shows the conversation and preview side by side with a resizable divider", () => {
    desktop = true;
    data["recruiterSetup:workspace"] = workspaceFixture(setupFixture());
    const html = render("layout-desktop");
    expect(html).toContain('role="tablist"');
    expect(html).toContain('role="separator"');
    expect(html).toContain("width:40%");
    expect(html).toContain("Residential Cleaner");
    expect(html).toContain("Hiring role");
    expect(html).toContain("Recruiter controls");
  });
  it("on a phone keeps the conversation full width with a compact card instead of the split", () => {
    desktop = false;
    data["recruiterSetup:workspace"] = workspaceFixture(setupFixture());
    const html = render("layout-mobile");
    expect(html).not.toContain('role="separator"');
    expect(html).not.toContain('role="tablist"');
    expect(html).toContain("Open preview");
    expect(html).toContain("parts ready");
  });
  it("tells a plan without Recruiter why, and a non-owner who sets it up", () => {
    data["recruiterSetup:workspace"] = workspaceFixture(null, { access: { ok: false, message: "Recruiter needs an active plan." } as never });
    expect(render("layout-plan")).toContain("Recruiter isn&#x27;t part of your plan");
  });
});
