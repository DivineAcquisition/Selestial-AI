import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { AgentPageView } from "@/components/marketing/agent-page";
import { JsonLd } from "@/components/seo/json-ld";
import { PublicPage } from "@/components/trust/public-page";
import { SITE_ORIGIN } from "@/lib/constants";
import { hostMap } from "@/lib/hosts";
import { AGENT_PAGE_IDS, agentPage, agentPagePath } from "@/lib/marketing/agent-pages";
import { agentPageGraph } from "@/lib/seo/structured-data";
import { loadPublicTrust } from "@/lib/trust/public";

type Props = { params: Promise<{ agent: string }> };

export const revalidate = 300;
export const dynamicParams = false;

export function generateStaticParams() {
  return AGENT_PAGE_IDS.map((agent) => ({ agent }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const page = agentPage((await params).agent);
  if (!page) return {};
  return {
    title: `${page.name}${page.status === "coming_soon" ? " (coming soon)" : ""} · AI agent for cleaning companies`,
    description: page.pitch,
    alternates: { canonical: agentPagePath(page.id) },
  };
}

export default async function AgentPublicPage({ params }: Props) {
  const page = agentPage((await params).agent);
  if (!page) notFound();
  const trust = await loadPublicTrust();
  return (
    <PublicPage trust={trust}>
      <JsonLd graph={agentPageGraph(page, hostMap(process.env).public ?? SITE_ORIGIN)} />
      <AgentPageView agent={page} />
    </PublicPage>
  );
}
