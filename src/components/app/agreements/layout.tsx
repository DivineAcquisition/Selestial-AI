"use client";

import { usePathname } from "next/navigation";
import { useQuery } from "convex/react";

import { AskAbout } from "@/components/app/agentic";
import { AddMenu } from "@/components/app/agentic/list-toolbar";
import { useCompany } from "@/components/app/company";
import { PageHeader, PageTabs } from "@/components/app/layout";
import { AGREEMENT_TABS, AGREEMENTS_ROOT } from "@/lib/app/agreements";

import { api } from "../../../../convex/_generated/api";

/** The three ways to start an agreement, in the header's one "New agreement" menu. */
export const AGREEMENT_STARTS = [
  { label: "Build with Selestial", href: `${AGREEMENTS_ROOT}/new?mode=selestial` },
  { label: "Use a template", href: `${AGREEMENTS_ROOT}/new?mode=template` },
  { label: "Upload an agreement", href: `${AGREEMENTS_ROOT}/new?mode=upload` },
] as const;

/**
 * Every Agreements page sits inside this: the three ways to start (one "New agreement" menu), and the workspace's own navigation.
 * A single agreement or template opens in the same frame so the way back is always the library.
 */
export function AgreementsLayout({ children }: { children: React.ReactNode }) {
  const { companyId } = useCompany();
  const pathname = usePathname() ?? AGREEMENTS_ROOT;
  const catalog = useQuery(api.companyAgreements.catalog, { companyId });
  const canDraft = catalog ? catalog.capabilities.includes("draft") : true;
  const active = AGREEMENT_TABS.find((tab) => (tab.href === AGREEMENTS_ROOT ? pathname === AGREEMENTS_ROOT : pathname === tab.href || pathname.startsWith(`${tab.href}/`)));
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
      <PageHeader
        title="Agreements"
        lead="Your customer, workforce and business agreements: drafts built from your own details, reviewed by a person, signed, and kept through renewal."
        actions={
          canDraft ? (
            <>
              <AskAbout prompt="Help me prepare an agreement for a client. Don't send it." />
              <AddMenu label="New agreement" actions={[...AGREEMENT_STARTS]} />
            </>
          ) : null
        }
      />
      <PageTabs label="Agreements" activeId={active?.id} tabs={AGREEMENT_TABS.map((tab) => ({ id: tab.id, label: tab.label, href: tab.href }))} />
      <div className="min-w-0">{children}</div>
    </div>
  );
}
