import type { Metadata } from "next";

import { AgentsIndex } from "@/components/marketing/agent-page";
import { PublicPage } from "@/components/trust/public-page";
import { DEPARTMENT_VIEWS } from "@/lib/marketing/catalog";
import { FOOTER } from "@/lib/marketing/content";
import { loadPublicTrust } from "@/lib/trust/public";

const AGENTS_DESCRIPTION = `Selestial\u2019s AI agents for cleaning companies, by department: ${DEPARTMENT_VIEWS.map((department) => `${department.name} (${department.agents.map((agent) => agent.name).join(", ")})`).join("; ")}. ${FOOTER.availability}`;

export const metadata: Metadata = {
  title: "The agents",
  description: AGENTS_DESCRIPTION,
  alternates: { canonical: "/agents" },
};

export const revalidate = 300;

export default async function AgentsPage() {
  const trust = await loadPublicTrust();
  return (
    <PublicPage trust={trust}>
      <AgentsIndex />
    </PublicPage>
  );
}
