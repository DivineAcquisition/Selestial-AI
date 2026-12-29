"use client";

/** Finance › Team Pay › everyone: what each person is owed, and the one reason any of it can't go. Each opens their own page. */
import { useQuery } from "convex/react";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { TextInput } from "@/components/app/form";
import { OpenButton } from "@/components/app/open-button";
import { Answer, FOCUS, WHITE } from "@/components/app/white-glass";
import { ChevronRight } from "@/components/icons";
import { Skeleton } from "@/components/ui/skeleton";
import { usd } from "@/lib/app/finance";
import { cn } from "@/lib/utils";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { PayFace } from "../pay-shared";
import { goTo, stillOwed, usePay, whyWaiting, type PayNav } from "./data";

type Row = { id: Id<"cleaners">; name: string; cents: number; line: string; bad: boolean; ready: boolean };

export function PayPeople({ nav }: { nav: PayNav }) {
  const { companyId } = useCompany();
  const pay = usePay(null);
  const seen = useQuery(api.teamPay.overview, { companyId, filter: "all" });
  const [find, setFind] = useState("");
  if (!pay || !seen) return <div aria-busy className="grid gap-5"><Skeleton className="h-12 w-72 rounded-xl" /><Skeleton className="h-96 rounded-3xl" /></div>;
  const { data, able, banks, byBank } = pay;
  const rows: Row[] = data.contractors.map((w) => {
    const ready = able.includes(w), owed = stillOwed(w);
    const line = ready ? (w.pendingReviewCents ? "Ready, and some to check" : "Ready to pay") : owed > 0 ? whyWaiting(w, byBank ? banks.get(w.cleanerId) : undefined) : w.inFlightCents ? "On its way" : "Nothing owed";
    return { id: w.cleanerId, name: w.name, cents: owed, line, ready, bad: !ready && owed > 0 && !w.pendingReviewCents };
  });
  for (const o of data.others) rows.push({ id: o.cleanerId, name: o.name, cents: o.outstandingCents - o.inFlightCents, line: o.route === "payroll" ? "Employee, through your payroll" : "Paid through their company", ready: false, bad: false });
  for (const c of seen.noPay) if (!rows.some((r) => r.id === c.id)) rows.push({ id: c.id, name: c.name, cents: 0, line: "No pay set", ready: false, bad: true });
  for (const r of seen.rows) if (!rows.some((x) => x.id === r.cleanerId)) rows.push({ id: r.cleanerId, name: r.cleaner, cents: 0, line: "Nothing owed", ready: false, bad: false });
  rows.sort((a, b) => b.cents - a.cents || a.name.localeCompare(b.name));
  const shown = rows.filter((r) => r.name.toLowerCase().includes(find.trim().toLowerCase()));
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
      <Answer over="Team pay" title={rows.length === 1 ? "One person on your team." : `${rows.length} people on your team.`} back={{ label: "Back to Team pay", go: () => goTo(nav, {}) }} />
      {rows.length > 5 ? <TextInput type="search" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find by name" aria-label="Find by name" className="max-w-sm" /> : null}
      <ul aria-label="Everyone" className={cn("overflow-hidden rounded-3xl", WHITE)}>
        {shown.map((r) => (
          <li key={r.id} className="border-t border-[#ece9f5] first:border-t-0 dark:border-white/10">
            <OpenButton onClick={() => goTo(nav, { view: "person", cleaner: r.id })} className={cn("flex min-h-18 w-full items-center gap-3.5 px-4 py-3 text-left hover:bg-brand-500/[.04] @2xl/main:px-6", FOCUS, "focus-visible:-outline-offset-2")}>
              <PayFace name={r.name} size="md" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-base font-semibold tracking-[-0.015em] text-strong">{r.name}</span>
                <span className={cn("line-clamp-2 block text-sm leading-snug", r.bad ? "text-destructive-foreground" : r.ready ? "font-medium text-brand-300" : "text-muted-foreground")}>{r.line}</span>
              </span>
              <span className="text-right text-base font-semibold text-strong tabular-nums">{usd(r.cents)}<span className="block text-xs font-normal text-muted-foreground">owed</span></span>
              <ChevronRight aria-hidden className="size-4 shrink-0 text-brand-300" />
            </OpenButton>
          </li>
        ))}
        {shown.length ? null : <li className="px-6 py-8 text-center text-sm text-muted-foreground">{rows.length ? `No one called “${find.trim()}”.` : "Nobody has worked a job yet."}</li>}
      </ul>
    </div>
  );
}
