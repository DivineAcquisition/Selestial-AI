import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { CompareDetailView } from "@/components/marketing/compare-page";
import { JsonLd } from "@/components/seo/json-ld";
import { PublicPage } from "@/components/trust/public-page";
import { SITE_ORIGIN } from "@/lib/constants";
import { hostMap } from "@/lib/hosts";
import { COMPARE_IDS, competitor, comparePath } from "@/lib/marketing/compare";
import { compareGraph } from "@/lib/seo/structured-data";
import { loadPublicTrust } from "@/lib/trust/public";

type Props = { params: Promise<{ competitor: string }> };

export const revalidate = 300;
export const dynamicParams = false;

export function generateStaticParams() {
  return COMPARE_IDS.map((id) => ({ competitor: id }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const c = competitor((await params).competitor);
  if (!c) return {};
  return {
    title: `Selestial vs ${c.name} for cleaning companies`,
    description: `Selestial's AI agents for cleaning companies compared with ${c.name}: what each is built for, how the work gets done, AI, price, and moving your records over.`,
    alternates: { canonical: comparePath(c.id) },
  };
}

export default async function CompareCompetitorPage({ params }: Props) {
  const c = competitor((await params).competitor);
  if (!c) notFound();
  const trust = await loadPublicTrust();
  return (
    <PublicPage trust={trust}>
      <JsonLd graph={compareGraph(c, hostMap(process.env).public ?? SITE_ORIGIN)} />
      <CompareDetailView c={c} />
    </PublicPage>
  );
}
