import type { Metadata } from "next";

import { AgentsIndex } from "@/components/marketing/agent-page";
import { JsonLd } from "@/components/seo/json-ld";
import { PublicPage } from "@/components/trust/public-page";
import { SITE_ORIGIN } from "@/lib/constants";
import { hostMap } from "@/lib/hosts";
import { loadSale } from "@/lib/pricing/load";
import { webPage } from "@/lib/seo/structured-data";
import { loadPublicTrust } from "@/lib/trust/public";

const AGENTS_DESCRIPTION = "AI agents for cleaning companies: quotes and booking, hiring, dispatch and call-outs, customer care, quality and retention. You set what each may do.";

export const metadata: Metadata = {
  title: "The agents",
  description: AGENTS_DESCRIPTION,
  alternates: { canonical: "/agents" },
};

export const revalidate = 300;

export default async function AgentsPage() {
  const [trust, sale] = await Promise.all([loadPublicTrust(), loadSale()]);
  const origin = hostMap(process.env).public ?? SITE_ORIGIN;
  return (
    <PublicPage trust={trust} sale={sale}>
      <JsonLd graph={[webPage(`${origin}/agents`, origin, { name: "Selestial's AI agents for cleaning companies", description: AGENTS_DESCRIPTION })]} />
      <AgentsIndex sale={sale} />
    </PublicPage>
  );
}
