"use client";

/**
 * On an agent's own page, while its first work from setup is still open: the same stage, records and next step setup and
 * Home show, from the same server answer. It asks for nothing when setup never ran, when this agent wasn't chosen, or
 * once its work is dealt with.
 */
import { useQuery } from "convex/react";
import Link from "next/link";
import { usePathname } from "next/navigation";

import { useCompany } from "@/components/app/company";
import { Button } from "@/components/ui/button";

import { api } from "../../../../convex/_generated/api";
import { agentForPath } from "../../../../convex/lib/billing/entitlements";
import { RetryButton, StagePill } from "./status-parts";

const OPEN = new Set(["ready_for_review", "awaiting_input", "awaiting_connection", "failed", "removed", "processing", "queued"]);

export function AgentSetupStrip() {
  const { companyId } = useCompany();
  const pathname = usePathname();
  const agent = agentForPath(pathname);
  // Asked first, from one row, so an established company's agent pages never pay for the full answer.
  const relevant = useQuery(api.setupStatus.relevant, agent ? { companyId, agent } : "skip");
  const status = useQuery(api.setupStatus.overview, relevant ? { companyId } : "skip");
  const row = status?.outcomes.find((item) => item.agent === agent && item.chosen);
  if (!row || !OPEN.has(row.stage)) return null;
  const here = row.next && row.next.href.split(/[?#]/)[0] === pathname;
  return (
    <aside className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-brand-500/25 bg-brand-subtle px-3.5 py-2.5 text-sm" aria-label={`${row.agentName}'s first work from setup`} data-agent-strip={row.stage}>
      <StagePill outcome={row} />
      <p className="min-w-0 flex-1 basis-56 text-strong">{row.words}</p>
      {row.next && !here ? (
        <Button variant="outline" size="sm" className="min-h-11 sm:min-h-8" render={<Link href={row.next.href} />}>
          {row.next.label}
        </Button>
      ) : null}
      {row.retry && row.stage !== "ready_for_review" ? <RetryButton retry={row.retry} stage={row.stage} /> : null}
      <Link href="/app/setup?step=result" className="inline-flex min-h-11 items-center rounded text-xs font-medium text-brand-700 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500 sm:min-h-0">
        All setup results
      </Link>
    </aside>
  );
}
