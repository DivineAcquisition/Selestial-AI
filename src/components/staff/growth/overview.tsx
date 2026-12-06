"use client";

/**
 * Staff › Growth › Overview: what needs a person today, then a compact conversion summary. Every item opens the
 * record or the action it is about; every number comes from Selestial's own records and says when it is capped.
 */
import { useQuery } from "convex/react";
import Link from "next/link";
import { useMemo } from "react";

import { PageHeader, Panel } from "@/components/app/shell";
import { useNow } from "@/components/app/use-now";
import { ArrowUpRight, Plus } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState, ListSkeleton, Monogram, StatTile, type Tone, formatWhen } from "@/components/staff/ui";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import { money, today } from "./shared";

const GROUPS: { key: string; label: string; kinds: string[] }[] = [
  { key: "replies", label: "Replies waiting", kinds: ["reply", "escalation"] },
  { key: "calls", label: "Calls today", kinds: ["call_unrecorded", "call"] },
  { key: "follow", label: "Follow-ups due", kinds: ["task"] },
  { key: "checkout", label: "Checkout awaiting payment", kinds: ["checkout"] },
  { key: "setup", label: "Setup and value", kinds: ["blocked", "no_value"] },
  { key: "automation", label: "Automation needing a person", kinds: ["automation_failed", "automation_uncertain", "automation_escalated", "message_failed", "message_unconfirmed", "automation_paused"] },
  { key: "nothing", label: "No next step", kinds: ["no_next_step"] },
];

const TONE_DOT: Record<string, string> = { danger: "bg-destructive", warning: "bg-warning", brand: "bg-brand-500", neutral: "bg-border" };

function Summary({ canFinance }: { canFinance: boolean }) {
  const data = useQuery(api.growth.summary, {});
  const now = useNow();
  const revenue = useQuery(api.growthRevenue.summary, canFinance && now ? { env: "production" as const, from: now - 30 * 86_400_000, to: now } : "skip");
  const count = (value: { count: number; capped: boolean } | undefined) => (value ? `${value.count}${value.capped ? "+" : ""}` : undefined);
  return (
    <Panel title="Last 30 days" action={<span className="text-xs text-muted-foreground">From Selestial&apos;s own records</span>}>
      <div className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-5">
        <StatTile label="New prospects" value={count(data?.captured)} href="/staff/growth/contacts" />
        <StatTile label="Calls held" value={data?.held} hint={data ? `${data.noShow} recorded no-show${data.noShow === 1 ? "" : "s"}${data.unrecorded ? ` · ${data.unrecorded} not yet recorded` : ""}` : undefined} />
        <StatTile label="Paid (billing verified)" value={count(data?.paid)} tone="success" />
        <StatTile label="Held call → paid" value={data ? (data.callToPaid === null ? "—" : `${Math.round(data.callToPaid * 100)}%`) : undefined} hint={data && data.callToPaid === null ? "No held calls recorded yet" : "Payments over held calls in the window"} />
        {canFinance ? (
          <StatTile label="Subscription MRR" value={revenue ? money(revenue.mrr.cents) : undefined} hint="Production billing, now" href="/staff/growth/revenue" tone="brand" />
        ) : (
          <StatTile label="Revenue" value="—" hint="Needs the Growth finance permission" />
        )}
      </div>
      {data && data.unrecorded ? <p className="border-t border-border px-5 py-2.5 text-xs text-muted-foreground">Conversion counts only calls whose attendance is recorded. {data.unrecorded} past call{data.unrecorded === 1 ? " is" : "s are"} still unrecorded and are left out rather than guessed.</p> : null}
    </Panel>
  );
}

export function GrowthOverview() {
  const day = useMemo(() => today(), []);
  const data = useQuery(api.growth.overview, day);
  const groups = useMemo(() => {
    if (!data) return [];
    // One line per contact in a group (a reply and its AI hand-off are the same piece of work), and "No next step"
    // leaves out anyone already listed above.
    const listed = new Set<string>();
    return GROUPS.map((g) => {
      const mine = new Set<string>();
      const items = data.items.filter((item) => {
        if (!g.kinds.includes(item.kind) || mine.has(item.prospectId) || (g.key === "nothing" && listed.has(item.prospectId))) return false;
        mine.add(item.prospectId);
        return true;
      });
      for (const id of mine) listed.add(id);
      return { ...g, items };
    }).filter((g) => g.items.length);
  }, [data]);
  return (
    <div className="grid gap-5">
      <PageHeader
        title="Growth"
        lead="Selestial’s own prospects and customers, from first touch to a working account."
        actions={
          <Button size="sm" render={<Link href="/staff/growth/contacts?new=1" />}>
            <Plus className="size-4" aria-hidden /> New contact
          </Button>
        }
      />
      {data === undefined ? (
        <ListSkeleton rows={4} />
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {(
              [
                ["Replies waiting", ["reply", "escalation"], "danger", "/staff/growth/inbox?filter=needs_reply"],
                ["Calls today", ["call", "call_unrecorded"], "brand", null],
                ["Follow-ups due", ["task"], "warning", null],
                ["Needs a person", ["automation_failed", "automation_uncertain", "automation_escalated", "message_failed", "message_unconfirmed"], "danger", null],
              ] as const
            ).map(([label, kinds, tone, href]) => {
              const n = data.items.filter((i) => (kinds as readonly string[]).includes(i.kind)).length;
              return <StatTile key={label} label={label} value={n} tone={n ? (tone as Tone) : "neutral"} href={href ?? `#${label.toLowerCase().replace(/\W+/g, "-")}`} />;
            })}
          </div>
          <Panel title="Needs attention" action={<span className="text-xs text-muted-foreground">{data.items.length} item{data.items.length === 1 ? "" : "s"}</span>}>
            {groups.length === 0 ? (
              <div className="p-4">
                <EmptyState title="Nothing needs you right now" body="Replies, calls, follow-ups and anything automation couldn't finish will appear here." />
              </div>
            ) : (
              <div className="divide-y divide-border">
                {groups.map((g) => (
                  <section key={g.key} id={g.label.toLowerCase().replace(/\W+/g, "-")} aria-label={g.label} className="px-4 py-3 sm:px-5">
                    <h3 className="mb-2 flex items-center gap-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                      {g.label} <Badge size="sm" variant="outline">{g.items.length}</Badge>
                      {g.key === "nothing" && data.counts.noNextStep > g.items.length ? <span className="font-normal normal-case">showing {g.items.length} of {data.counts.noNextStep} (from the {data.counts.noNextStepScanned} most recently updated)</span> : null}
                    </h3>
                    <ul className="grid gap-1.5">
                      {g.items.map((item) => (
                        <li key={`${item.kind}-${item.prospectId}`}>
                          <Link href={item.href} className="group flex items-center gap-3 rounded-xl border border-transparent px-2 py-2 hover:border-border hover:bg-muted/40 focus-visible:outline-2 focus-visible:outline-brand-500">
                            <span aria-hidden className={cn("size-2 shrink-0 rounded-full", TONE_DOT[item.tone])} />
                            <Monogram name={item.title} />
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-sm font-medium text-strong">{item.title}</span>
                              <span className="block truncate text-xs text-muted-foreground">{item.detail}</span>
                            </span>
                            {item.at ? <span className="hidden text-xs text-muted-foreground tabular-nums sm:inline">{formatWhen(item.at)}</span> : null}
                            <ArrowUpRight className="size-4 text-muted-foreground opacity-0 group-hover:opacity-100" aria-hidden />
                          </Link>
                        </li>
                      ))}
                    </ul>
                  </section>
                ))}
              </div>
            )}
          </Panel>
          <Summary canFinance={data.canFinance} />
        </>
      )}
    </div>
  );
}
