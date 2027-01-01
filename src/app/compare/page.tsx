import type { Metadata } from "next";

import { CompareHubView } from "@/components/marketing/compare-page";
import { JsonLd } from "@/components/seo/json-ld";
import { PublicPage } from "@/components/trust/public-page";
import { SITE_ORIGIN } from "@/lib/constants";
import { hostMap } from "@/lib/hosts";
import { COMPARE_HUB, COMPARE_PATH } from "@/lib/marketing/compare";
import { loadSale } from "@/lib/pricing/load";
import { compareHubGraph } from "@/lib/seo/structured-data";
import { loadPublicTrust } from "@/lib/trust/public";

export const metadata: Metadata = {
  title: "Compare Selestial",
  description: COMPARE_HUB.description,
  alternates: { canonical: COMPARE_PATH },
};

export const revalidate = 300;

export default async function ComparePage() {
  const [trust, sale] = await Promise.all([loadPublicTrust(), loadSale()]);
  return (
    <PublicPage trust={trust} sale={sale}>
      <JsonLd graph={compareHubGraph(hostMap(process.env).public ?? SITE_ORIGIN)} />
      <CompareHubView />
    </PublicPage>
  );
}
