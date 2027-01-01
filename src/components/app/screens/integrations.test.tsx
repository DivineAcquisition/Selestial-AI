/**
 * Settings › Connected apps, rendered with made-up data. Mocked: no Convex. Cards are condensed (a few words
 * each); the full detail and the way to connect are in the sheet a card opens.
 */
import { getFunctionName } from "convex/server";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { CompanyProvider, type Role } from "@/components/app/company";
import { INTEGRATIONS } from "@/lib/app/integrations";

import type { Id } from "../../../../convex/_generated/dataModel";

const overview: { publicApi: null; quickbooksCopies: boolean; jobber: string | null; live: object; requested: { integrationId: string; requestedAt: number }[] } = {
  publicApi: null,
  quickbooksCopies: false,
  jobber: null,
  live: { highlevel: { state: "ready", detail: null }, quo: { state: "connected", detail: "+15125550100" } },
  requested: [],
};
vi.mock("convex/react", () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0]) => (getFunctionName(ref) === "integrations:overview" ? overview : undefined),
  useMutation: () => vi.fn(),
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/app/settings/connected-apps", useRouter: () => ({ replace: () => undefined, push: () => undefined }), useSearchParams: () => new URLSearchParams() }));

const { IntegrationsScreen, IntegrationDetail } = await import("./integrations");

const companyId = "company1" as Id<"companies">;
const render = (role: Role, node: React.ReactNode) => renderToStaticMarkup(<CompanyProvider company={{ companyId, name: "Elm Cleaning", timezone: "America/Chicago", role }}>{node}</CompanyProvider>);
const highLevel = INTEGRATIONS.find((row) => row.id === "highlevel")!;

describe("Integrations page", () => {
  it("shows condensed cards: a brief line each, the full description only once opened", () => {
    const html = render("owner", <IntegrationsScreen embedded />);
    for (const integration of INTEGRATIONS) {
      if (integration.id !== "quickbooks-online") expect(html, integration.id).toContain(integration.brief.replace(/'/g, "&#x27;"));
      expect(html, integration.id).not.toContain(integration.does.replace(/'/g, "&#x27;"));
    }
    expect(html).toContain("HighLevel");
  });

  it("keeps what isn't built out of the tools that work, in one list an Owner can ask from", () => {
    const html = render("owner", <IntegrationsScreen embedded />);
    const [working, asked] = html.split("Request an integration");
    for (const integration of INTEGRATIONS) {
      const row = `>${integration.name}<`;
      const planned = integration.status.kind === "planned";
      expect(working!.includes(row), integration.name).toBe(!planned);
      expect(asked!.includes(row), integration.name).toBe(planned);
    }
    expect(html).not.toMatch(/coming soon|early access/i);
    expect(html).toContain(`${INTEGRATIONS.filter((row) => row.status.kind !== "planned").length} tools your team can use.`);
    // Meta is asked for nowhere: it has its own place in Marketing. Everything else has one Request button.
    expect(asked!.match(/>Request</g)).toHaveLength(INTEGRATIONS.filter((row) => row.status.kind === "planned").length - 1);
    expect(render("office", <IntegrationsScreen embedded />)).not.toContain(">Request<");
  });

  it("says QuickBooks only connects until copying is open, on its card and once opened", () => {
    const quickbooks = INTEGRATIONS.find((row) => row.id === "quickbooks-online")!;
    const detail = (copies: boolean) => render("owner", <IntegrationDetail integration={quickbooks} overview={{ ...overview, quickbooksCopies: copies } as never} onManage={() => undefined} />);
    expect(render("owner", <IntegrationsScreen embedded />)).toContain("Connection only.");
    expect(detail(false)).toContain("Connection only.");
    expect(detail(true)).not.toContain("Connection only.");
  });

  it("shows Jobber, with where it stands, only to a company that has it", () => {
    expect(render("owner", <IntegrationsScreen embedded />)).not.toContain("Jobber");
    overview.jobber = "reconnect_required";
    const html = render("owner", <IntegrationsScreen embedded />);
    overview.jobber = null;
    expect(html).toContain('href="/app/settings/jobber"');
    expect(html).toContain("Reconnect required");
  });

  it("opens to the full detail and the way to connect, here HighLevel", () => {
    const html = render("owner", <IntegrationDetail integration={highLevel} overview={overview as never} onManage={() => undefined} />);
    expect(html).toContain("HighLevel stays your inbox");
    expect(html).toContain("reply in HighLevel");
    expect(html).toContain('href="/app/settings/connected-apps/highlevel"');
    expect(html).toContain("Connect HighLevel");
    expect(html).toContain("Used by");
  });

  it("offers no connect button while Selestial hasn't switched the integration on", () => {
    const html = render("owner", <IntegrationDetail integration={highLevel} overview={{ ...overview, live: { highlevel: { state: "not_set_up", detail: null } } } as never} onManage={() => undefined} />);
    expect(html).toContain("Selestial still has to switch this on");
    expect(html).not.toContain("Connect HighLevel");
  });
});
