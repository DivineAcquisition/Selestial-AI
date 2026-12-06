/**
 * The Growth visual harness's page (tests/visual/growth.mjs): the real Growth screens inside the real Growth frame,
 * answered from tests/fixtures/growthScreens.json through the interaction harness's stand-ins for "convex/react"
 * and "next/*". `?screen=` picks the screen.
 */
import { createRoot } from "react-dom/client";

import { AcquisitionSettings } from "@/components/staff/acquisition/settings";
import { GrowthCampaigns } from "@/components/staff/growth/campaigns";
import { GrowthContact } from "@/components/staff/growth/contact";
import { GrowthContacts } from "@/components/staff/growth/contacts";
import { GrowthImport } from "@/components/staff/growth/import";
import { GrowthInbox } from "@/components/staff/growth/inbox";
import { GrowthJourney, GrowthJourneys } from "@/components/staff/growth/journeys";
import { GrowthOverview } from "@/components/staff/growth/overview";
import { GrowthPipeline } from "@/components/staff/growth/pipeline";
import { GrowthRevenue } from "@/components/staff/growth/revenue";
import { GrowthScope } from "@/components/staff/growth/scope";
import { GrowthSettings } from "@/components/staff/growth/settings";
import { GrowthFrame } from "@/components/staff/growth/shared";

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
};

createRoot(document.getElementById("root")!).render(<GrowthFrame>{SCREENS[screen]?.() ?? <p>No screen “{screen}”.</p>}</GrowthFrame>);
