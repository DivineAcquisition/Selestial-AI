/**
 * Dispatch's checklists: rooms and tasks with a "Require photo" switch, never typed syntax, and an honest account of
 * where each list comes from (a service's included tasks, or a list customized in Dispatch) with a way back to the
 * service's list. Rendered over the shape `dispatchOps.checklistTemplates` returns.
 */
import { getFunctionName } from "convex/server";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { CompanyProvider } from "@/components/app/company";

const base = { items: [], createdAt: 1, by: "Maria", retired: false, serviceRef: null, customizedBy: null, customizes: 0, customizing: 0 };
const templates = [
  { ...base, templateId: "s1", serviceType: "Deep clean", version: 3, source: "service", nameKey: "deep clean", serviceRef: "deep", inUse: false, customizedBy: "c1", items: [{ label: "Wipe counters", section: "Kitchen", requiresPhoto: false }] },
  { ...base, templateId: "c1", serviceType: "Deep clean", version: 2, source: "custom", nameKey: "deep clean", inUse: true, customizes: 1, customizing: 1, items: [{ label: "Wipe counters", section: "Kitchen", requiresPhoto: true }, { label: "Scrub tub", section: "Bathroom", requiresPhoto: false }] },
  { ...base, templateId: "s2", serviceType: "Standard", version: 1, source: "service", nameKey: "standard", serviceRef: "std", inUse: true, items: [{ label: "Dust", requiresPhoto: false }] },
  { ...base, templateId: "c9", serviceType: "Move-out", version: 4, source: "custom", nameKey: "move-out", inUse: false, retired: true, items: [{ label: "Inside oven", requiresPhoto: true }] },
];

vi.mock("convex/react", () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0]) => (getFunctionName(ref) === "dispatchOps:checklistTemplates" ? templates : undefined),
  useMutation: () => async () => undefined,
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/app/agents/dispatch/playbook", useRouter: () => ({ replace: () => undefined, push: () => undefined }), useSearchParams: () => new URLSearchParams() }));

const { Checklists } = await import("./checklists");

const html = (canEdit: boolean, role: "owner" | "manager" | "office" = "owner") =>
  renderToStaticMarkup(
    <CompanyProvider company={{ companyId: "c" as never, name: "Alpha Cleaning", timezone: "America/Chicago", role }}>
      <Checklists canEdit={canEdit} />
    </CompanyProvider>,
  );
const text = (page: string) => page.replace(/<[^>]+>/g, " ").replace(/&#x27;|&#39;/g, "'").replace(/&amp;/g, "&").replace(/&rsquo;/g, "’").replace(/\s+/g, " ");

describe("Dispatch checklists", () => {
  it("labels each list's source and offers the way back from a customization", () => {
    const words = text(html(true));
    expect(words).toContain("From the service's included tasks");
    expect(words).toContain("Customized in Dispatch");
    expect(words).toContain("Used instead of the service's own list for new visits.");
    expect(words).toContain("Use the service's checklist again");
    expect(words).toContain("Not used for new visits right now: a list customized in Dispatch is newer.");
    // Summaries are in words, with photos counted, never as syntax.
    expect(words).toContain("2 tasks in 2 rooms · 1 needs a photo");
    expect(words).not.toContain("[photo]");
    expect(words).not.toContain("one per line");
    // A service already customized is changed through its customized list, so it offers no second customization.
    expect(words.match(/Customize for Dispatch/g)?.length).toBe(1);
    expect(words).toContain("Not used for new visits · 1");
  });

  it("lets someone who cannot edit read every list and change nothing", () => {
    const words = text(html(false, "office"));
    expect(words).toContain("Deep clean");
    expect(words).not.toContain("Customize for Dispatch");
    expect(words).not.toContain("Use the service's checklist again");
    expect(words).not.toContain("Add a checklist");
  });
});
