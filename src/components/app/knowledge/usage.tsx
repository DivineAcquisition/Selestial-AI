"use client";

import Link from "next/link";
import { useState } from "react";
import { useQuery } from "convex/react";

import { useCompany } from "@/components/app/company";
import { Notice, StateBadge, ToneBadge } from "@/components/app/knowledge/shared";
import { SegmentedControl } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/app/agentic";
import { entryPath, KNOWLEDGE_ROOT, OUTCOME, whenTime } from "@/lib/app/knowledge";

import { api } from "../../../../convex/_generated/api";

/**
 * Agent usage: which approved entries Chat and each agent leaned on, and where they found nothing. Built from
 * the record of citations (entry and version ids), never from the words sent to a model.
 */
export function AgentUsage() {
  const { companyId, timezone } = useCompany();
  const [days, setDays] = useState<"7" | "30" | "90">("30");
  const data = useQuery(api.knowledgeBase.usage, { companyId, days: Number(days) });
  if (!data) return <Skeleton className="h-72 rounded-2xl" />;
  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SegmentedControl
          label="Period"
          hideLabel
          density="compact"
          value={days}
          onChange={setDays}
          options={[
            { id: "7", label: "7 days" },
            { id: "30", label: "30 days" },
            { id: "90", label: "90 days" },
          ]}
        />
        {data.openGaps ? (
          <Link href={`${KNOWLEDGE_ROOT}/review`} className="text-sm font-medium text-brand-600 hover:underline">
            {data.openGaps} unanswered question{data.openGaps === 1 ? "" : "s"} in Needs review
          </Link>
        ) : null}
      </div>
      <section className="rounded-2xl border border-border bg-card">
        <header className="border-b border-border px-4 py-3 sm:px-5">
          <h2 className="font-heading text-base tracking-tight text-strong">By agent</h2>
          <p className="text-xs text-muted-foreground">Agents use knowledge at no extra charge. Only approved words they are allowed to read are ever used.</p>
        </header>
        <table className="w-full text-left text-sm">
          <thead className="text-xs text-muted-foreground">
            <tr>
              <th className="px-4 py-2 font-medium sm:px-5">Agent</th>
              <th className="px-2 py-2 text-right font-medium">Answered from knowledge</th>
              <th className="px-2 py-2 text-right font-medium">Nothing to use</th>
              <th className="px-2 py-2 text-right font-medium">Entries disagreed</th>
              <th className="px-4 py-2 text-right font-medium sm:px-5">Last used</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {data.readers.map((r) => (
              <tr key={r.id}>
                <th scope="row" className="px-4 py-2 font-medium text-strong sm:px-5">
                  {r.label}
                </th>
                <td className="px-2 py-2 text-right tabular-nums">{r.supported}</td>
                <td className="px-2 py-2 text-right tabular-nums">{r.missing}</td>
                <td className="px-2 py-2 text-right tabular-nums">{r.conflict}</td>
                <td className="px-4 py-2 text-right text-muted-foreground sm:px-5">{r.lastAt ? whenTime(r.lastAt, timezone) : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <div className="grid gap-5 lg:grid-cols-2">
        <section className="rounded-2xl border border-border bg-card">
          <header className="border-b border-border px-4 py-3 sm:px-5">
            <h2 className="font-heading text-base tracking-tight text-strong">Most used entries</h2>
            {data.unused ? <p className="text-xs text-muted-foreground">{data.unused} approved entr{data.unused === 1 ? "y wasn't" : "ies weren't"} used in this period.</p> : null}
          </header>
          {data.top.length ? (
            <ul className="divide-y divide-border">
              {data.top.map((t) => (
                <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 sm:px-5">
                  <Link href={entryPath(t.id)} className="min-w-0 truncate text-sm font-medium text-brand-600 hover:underline">
                    {t.title}
                  </Link>
                  <span className="flex items-center gap-2 text-xs text-muted-foreground">
                    <StateBadge state={t.state} /> {t.count}× · {t.readers.join(", ")}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <Notice className="m-3">No entry was cited in this period.</Notice>
          )}
        </section>

        <section className="rounded-2xl border border-border bg-card">
          <header className="border-b border-border px-4 py-3 sm:px-5">
            <h2 className="font-heading text-base tracking-tight text-strong">Recent use</h2>
          </header>
          {data.recent.length ? (
            <ul className="divide-y divide-border">
              {data.recent.map((u) => (
                <li key={u.id} className="grid gap-1 px-4 py-2.5 text-sm sm:px-5">
                  <span className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium text-strong">
                      {u.reader} · <span className="font-normal text-muted-foreground">{u.purpose}</span>
                    </span>
                    <ToneBadge tone={OUTCOME[u.outcome]?.tone ?? "neutral"}>{OUTCOME[u.outcome]?.label ?? u.outcome}</ToneBadge>
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {u.cited.map((c) => c.title).join(", ") || "No entry"}
                    {u.hidden ? ` and ${u.hidden} your role doesn't include` : ""}
                    {u.record ? ` · ${u.record.label}` : ""} · {whenTime(u.at, timezone)}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState title="Not used yet" detail="When Chat or an agent answers from Company knowledge, it shows here with the entries it cited." />
          )}
        </section>
      </div>
    </div>
  );
}
