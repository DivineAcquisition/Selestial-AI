import type { Metadata } from "next";

import { ResourcesHub } from "@/components/resources/hub";
import { JsonLd } from "@/components/seo/json-ld";
import { PublicPage } from "@/components/trust/public-page";
import { APP_NAME, SITE_ORIGIN } from "@/lib/constants";
import { hostMap } from "@/lib/hosts";
import { RESOURCES_HUB, RESOURCES_PATH } from "@/lib/resources/content";
import { resourcesHubGraph } from "@/lib/seo/structured-data";
import { loadPublicTrust } from "@/lib/trust/public";

const share = { title: RESOURCES_HUB.metaTitle, description: RESOURCES_HUB.description };

export const metadata: Metadata = {
  ...share,
  alternates: { canonical: RESOURCES_PATH },
  openGraph: { ...share, siteName: APP_NAME, locale: "en_US", type: "website", url: RESOURCES_PATH },
  twitter: { ...share, card: "summary_large_image" },
};

export const revalidate = 300;

export default async function ResourcesPage() {
  const trust = await loadPublicTrust();
  return (
    <PublicPage trust={trust}>
      <JsonLd graph={resourcesHubGraph(hostMap(process.env).public ?? SITE_ORIGIN)} />
      <ResourcesHub />
    </PublicPage>
  );
}
