/**
 * Settings › Integrations, rendered with made-up data. Mocked: no Convex. Cards are condensed (a few words
 * each); the full detail and the way to connect are in the sheet a card opens.
 */
import { getFunctionName } from "convex/server";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { CompanyProvider, type Role } from "@/components/app/company";
import { INTEGRATIONS } from "@/lib/app/integrations";

import type { Id } from "../../../../convex/_generated/dataModel";

const overview = {
  publicApi: null,
  live: { highlevel: { state: "ready", detail: null }, quo: { state: "connected", detail: "+15125550100" } },
  requested: [],
};
vi.mock("convex/react", () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0]) => (getFunctionName(ref) === "integrations:overview" ? overview : undefined),
  useMutation: () => vi.fn(),
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/app/settings/integrations", useRouter: () => ({ replace: () => undefined, push: () => undefined }), useSearchParams: () => new URLSearchParams() }));

const { IntegrationsScreen, IntegrationDetail } = await import("./integrations");

const companyId = "company1" as Id<"companies">;
const render = (role: Role, node: React.ReactNode) => renderToStaticMarkup(<CompanyProvider company={{ companyId, name: "Elm Cleaning", timezone: "America/Chicago", role }}>{node}</CompanyProvider>);
const highLevel = INTEGRATIONS.find((row) => row.id === "highlevel")!;

describe("Integrations page", () => {
  it("shows condensed cards: a brief line each, the full description only once opened", () => {
    const html = render("owner", <IntegrationsScreen embedded />);
    for (const integration of INTEGRATIONS) {
      expect(html, integration.id).toContain(integration.brief.replace(/'/g, "&#x27;"));
      expect(html, integration.id).not.toContain(integration.does.replace(/'/g, "&#x27;"));
    }
    expect(html).toContain("HighLevel");
    expect(html).not.toContain("Request early access");
  });

  it("opens to the full detail and the way to connect, here HighLevel through Quality's playbook", () => {
    const html = render("owner", <IntegrationDetail integration={highLevel} overview={overview as never} onManage={() => undefined} />);
    expect(html).toContain("never sends through HighLevel");
    expect(html).toContain("read call transcriptions");
    expect(html).toContain('href="/app/agents/quality/playbook"');
    expect(html).toContain("Connect HighLevel");
    expect(html).toContain("Quality");
  });

  it("says HighLevel isn't connectable yet while Selestial's app isn't configured", () => {
    const html = render("owner", <IntegrationDetail integration={highLevel} overview={{ ...overview, live: { highlevel: { state: "not_set_up", detail: "Unavailable" } } } as never} onManage={() => undefined} />);
    expect(html).toContain("Unavailable");
    expect(html).not.toContain("Connect HighLevel");
  });
});
