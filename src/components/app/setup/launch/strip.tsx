"use client";

/**
 * The launch, in one line, where people already are: on Home (what is ready, what needs the Owner, the way in) and on an
 * agent's page (that agent's own part and its links). Both read the same answer as the launch page.
 */
import { useQuery } from "convex/react";
import Link from "next/link";
import { usePathname } from "next/navigation";

import { useCompany } from "@/components/app/company";
import { useNow } from "@/components/app/use-now";
import { ArrowUpRight } from "@/components/icons";
import { Button } from "@/components/ui/button";

import { api } from "../../../../../convex/_generated/api";
import { agentForPath } from "../../../../../convex/lib/billing/entitlements";
import { CopyText, RowPill } from "./shared";

/** A finished launch stays on hand this long, then steps aside. Its page keeps everything. */
const KEEP_MS = 14 * 86_400_000;
const box = "flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-brand-500/25 bg-brand-subtle px-3.5 py-2.5 text-sm";

export function LaunchHomeStrip() {
  const { companyId, role } = useCompany();
  const lead = role === "owner" || role === "manager";
  const view = useQuery(api.launch.strip, lead ? { companyId } : "skip");
  const now = useNow();
  if (!view) return null;
  if (!view.started)
    return view.isOwner ? (
      <aside className={box} aria-label="Review and launch">
        <p className="min-w-0 flex-1 basis-56 text-strong">
          <span className="font-medium">Go live when you&apos;re ready.</span> Review your prices, pages, terms and workflows together, then approve them once.
        </p>
        <Button variant="primary" size="sm" className="min-h-11 sm:min-h-8" render={<Link href="/app/setup/launch" />}>
          Review and launch
        </Button>
      </aside>
    ) : null;
  if (view.ready && now && now - view.approvedAt > KEEP_MS) return null;
  return (
    <aside className={box} aria-label={view.title}>
      <p className="min-w-0 flex-1 basis-56 text-strong">
        <span className="font-medium">{view.title}.</span> {view.rowsReady} of {view.rowsThatApply} parts ready{view.working ? `, ${view.working} still being worked on` : ""}
        {view.needsYou ? `, ${view.needsYou} ${view.needsYou === 1 ? "needs" : "need"} you` : ""}.
      </p>
      <Button variant="outline" size="sm" className="min-h-11 sm:min-h-8" render={<Link href="/app/setup/launch" />}>
        {view.ready ? "Open your links" : "See what's left"}
      </Button>
    </aside>
  );
}

export function LaunchAgentStrip() {
  const { companyId, role } = useCompany();
  const agent = agentForPath(usePathname());
  const view = useQuery(api.launch.strip, agent && (role === "owner" || role === "manager") ? { companyId, agent } : "skip");
  const now = useNow();
  if (!view?.started) return null;
  const mine = view.mine[0];
  if (!mine || mine.state === "not_applicable" || (mine.state === "ready" && now && now - view.approvedAt > KEEP_MS)) return null;
  return (
    <aside className={`${box} mb-4`} aria-label={`${mine.title} in your launch`}>
      <RowPill state={mine.state} />
      <span className="min-w-0 flex-1 basis-40 font-medium text-strong">{mine.title}</span>
      {mine.links.map((link) => (link.href.startsWith("mailto:") ? <CopyText key={link.href} value={link.href.slice(7)} label="the support address" idle="Copy address" /> : <CopyText key={link.href} value={link.href} label={`the ${link.label.toLowerCase()} link`} idle={`Copy ${link.label.toLowerCase()} link`} />))}
      <Link href="/app/setup/launch" className="inline-flex min-h-11 items-center gap-1 rounded text-xs font-medium text-brand-700 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500 sm:min-h-0">
        Your launch
        <ArrowUpRight className="size-3.5" aria-hidden />
      </Link>
    </aside>
  );
}
