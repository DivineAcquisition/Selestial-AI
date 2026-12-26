import type { Metadata } from "next";

import { ServicePageView } from "@/components/marketing/service-page";
import { JsonLd } from "@/components/seo/json-ld";
import { PublicPage } from "@/components/trust/public-page";
import { SITE_ORIGIN } from "@/lib/constants";
import { hostMap } from "@/lib/hosts";
import { SERVICE_PAGES, servicePagePath } from "@/lib/marketing/service-pages";
import { servicePageGraph } from "@/lib/seo/structured-data";
import { loadPublicTrust } from "@/lib/trust/public";

const page = SERVICE_PAGES["short-term-rentals"];

export const metadata: Metadata = { title: `${page.name} software with an AI team`, description: page.lead, alternates: { canonical: servicePagePath(page.id) } };
export const revalidate = 300;

export default async function Page() {
  const trust = await loadPublicTrust();
  return (
    <PublicPage trust={trust}>
      <JsonLd graph={servicePageGraph(page, hostMap(process.env).public ?? SITE_ORIGIN)} />
      <ServicePageView page={page} />
    </PublicPage>
  );
}
