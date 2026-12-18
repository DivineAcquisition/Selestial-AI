"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useQuery } from "convex/react";

import { useCompany } from "@/components/app/company";
import { PageHeader, PageTabs } from "@/components/app/layout";
import { Sparkles } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button-variants";
import { KNOWLEDGE_ROOT, KNOWLEDGE_TABS, teachPath, TEST_PATH } from "@/lib/app/knowledge";

import { api } from "../../../../convex/_generated/api";

/**
 * Every Company knowledge page sits inside this: Teach Selestial, and the workspace's own navigation. An entry
 * or a source opens in the same frame so the way back is always All knowledge. Sources are the Owner's and
 * Managers', and so is Decision review, so those tabs are not offered to Office.
 */
export function KnowledgeLayout({ children }: { children: React.ReactNode }) {
  const { companyId, role } = useCompany();
  const pathname = usePathname() ?? KNOWLEDGE_ROOT;
  const frame = useQuery(api.knowledgeBase.workspace, { companyId });
  const manager = role === "owner" || role === "manager";
  const tabs = KNOWLEDGE_TABS.filter((tab) => (tab.id !== "sources" && tab.id !== "decisions") || manager);
  const active =
    tabs.find((tab) => tab.href !== KNOWLEDGE_ROOT && (pathname === tab.href || pathname.startsWith(`${tab.href}/`))) ?? (pathname === KNOWLEDGE_ROOT ? tabs[0] : undefined);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
      <PageHeader
        title="Company knowledge"
        lead="How your company works, in your own words: policies, procedures, service standards and approved answers. Chat and every agent use only what an Owner or Manager approved, and say where it came from."
        actions={
          <>
            <Link href={TEST_PATH} className={buttonVariants({ variant: "ghost", size: "sm" })}>
              Test what Selestial knows
            </Link>
            <Link href={teachPath("templates")} className={buttonVariants({ variant: "secondary", size: "sm" })}>
              Use a template
            </Link>
            <Link href={teachPath()} className={buttonVariants({ variant: "primary", size: "sm" })}>
              <Sparkles aria-hidden /> Teach Selestial
            </Link>
          </>
        }
      />
      <PageTabs
        label="Company knowledge"
        activeId={active?.id}
        tabs={tabs.map((tab) => ({
          id: tab.id,
          label: tab.label,
          href: tab.href,
          trailing:
            tab.id === "review" && frame && frame.needsReview > 0 ? (
              <Badge variant={frame.blocking > 0 ? "warning" : "info"} size="sm">
                {frame.needsReview}
              </Badge>
            ) : undefined,
        }))}
      />
      <div className="min-w-0">{children}</div>
    </div>
  );
}
