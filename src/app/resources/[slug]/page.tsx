import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { ResourcePageView } from "@/components/resources/resource-page";
import { JsonLd } from "@/components/seo/json-ld";
import { PublicPage } from "@/components/trust/public-page";
import { APP_NAME, SITE_ORIGIN } from "@/lib/constants";
import { hostMap } from "@/lib/hosts";
import { canOpen, RESOURCE_IDS, resourceBy, resourcePath } from "@/lib/resources/content";
import { resourceGraph } from "@/lib/seo/structured-data";
import { loadPublicTrust } from "@/lib/trust/public";

type Props = { params: Promise<{ slug: string }> };

export const revalidate = 300;
export const dynamicParams = false;

export function generateStaticParams() {
  return RESOURCE_IDS.map((slug) => ({ slug }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const resource = resourceBy((await params).slug);
  if (!resource || !canOpen(resource)) return {};
  const share = { title: resource.metaTitle, description: resource.description };
  return {
    // The whole title is the question people type, so it isn't followed by the product's name.
    title: { absolute: resource.metaTitle },
    description: resource.description,
    alternates: { canonical: resourcePath(resource.id) },
    openGraph: { ...share, siteName: APP_NAME, locale: "en_US", type: "article", url: resourcePath(resource.id) },
    twitter: { ...share, card: "summary_large_image" },
    // A draft opens on previews only (canOpen), and is offered to nobody.
    ...(resource.status === "draft" ? { robots: { index: false, follow: false } } : {}),
  };
}

export default async function ResourcePage({ params }: Props) {
  const resource = resourceBy((await params).slug);
  if (!resource || !canOpen(resource)) notFound();
  const trust = await loadPublicTrust();
  return (
    <PublicPage trust={trust}>
      <JsonLd graph={resourceGraph(resource, hostMap(process.env).public ?? SITE_ORIGIN)} />
      <ResourcePageView resource={resource} />
    </PublicPage>
  );
}
