/**
 * The HQ visual harness's page (tests/visual/growth.mjs): the real HQ › Sales screens inside HQ's real shell, answered from tests/fixtures/growthScreens.json through the interaction harness's stand-ins for "convex/react" and
 * "next/*". `?screen=` picks the screen and `?role=growth` opens it as someone with the Growth role.
 */
import { createRoot } from "react-dom/client";

import { AdminsOnly, HqShell } from "@/components/hq/shell";
import { BookedCalls } from "@/components/hq/sales/booked-calls";
import { AcquisitionSettings } from "@/components/hq/sales/booking-settings";
import { GrowthCampaigns } from "@/components/hq/sales/campaigns";
import { GrowthContact } from "@/components/hq/sales/contact";
import { GrowthContacts } from "@/components/hq/sales/contacts";
import { GrowthImport } from "@/components/hq/sales/import";
import { GrowthInbox } from "@/components/hq/sales/inbox";
import { GrowthJourney, GrowthJourneys } from "@/components/hq/sales/journeys";
import { GrowthOverview } from "@/components/hq/sales/overview";
import { GrowthPipeline } from "@/components/hq/sales/pipeline";
import { GrowthRevenue } from "@/components/hq/sales/revenue";
import { GrowthScope } from "@/components/hq/sales/scope";
import { GrowthSettings } from "@/components/hq/sales/settings";
import { GrowthDataRights } from "@/components/hq/sales/data-rights";
import { GrowthPartners } from "@/components/hq/sales/partners";
import { GrowthSearch } from "@/components/hq/sales/search";
import { TrackingHealth } from "@/components/hq/sales/tracking";
import { CRAWLERS } from "@/lib/seo/crawlers";

import { ROLE_CAPABILITIES } from "../../convex/lib/support/catalog";

type Ids = { lena: string; ana: string; kai: string; dana: string; journey: string; importId: string };
const ids = (window as Window & { __ids?: Ids }).__ids!;
const screen = new URLSearchParams(window.location.search).get("screen") ?? "overview";
const id = <T,>(value: string) => value as unknown as T;

const SCREENS: Record<string, () => React.ReactNode> = {
  overview: () => <GrowthOverview />,
  contacts: () => <GrowthContacts />,
  contact: () => <GrowthContact prospectId={id(ids.lena)} />,
  "contact-kai": () => <GrowthContact prospectId={id(ids.kai)} />,
  scope: () => <GrowthScope prospectId={id(ids.kai)} />,
  import: () => <GrowthImport />,
  pipeline: () => <GrowthPipeline />,
  inbox: () => <GrowthInbox />,
  journeys: () => <GrowthJourneys />,
  journey: () => <GrowthJourney journeyId={id(ids.journey)} />,
  campaigns: () => <GrowthCampaigns />,
  revenue: () => <GrowthRevenue />,
  settings: () => <GrowthSettings />,
  booking: () => <AcquisitionSettings />,
  demos: () => <BookedCalls />,
  tracking: () => (
    <AdminsOnly>
      <TrackingHealth />
    </AdminsOnly>
  ),
  partners: () => <GrowthPartners />,
  search: () => <GrowthSearch policy={{ production: false, training: "disallow", crawlers: CRAWLERS.map((crawler) => ({ ...crawler, allowed: crawler.purpose !== "training" })) }} origin="https://www.selestial.io" />,
  "data-rights": () => <GrowthDataRights />,
};

const role = new URLSearchParams(window.location.search).get("role") === "growth" ? "growth" : "admin";
const me = { role, name: "Malik", email: "malik@example.com", capabilities: [...ROLE_CAPABILITIES[role]] } as const;

createRoot(document.getElementById("root")!).render(<HqShell me={{ ...me, capabilities: [...me.capabilities] }}>{SCREENS[screen]?.() ?? <p>No screen “{screen}”.</p>}</HqShell>);
