"use client";

import { useQuery } from "convex/react";
import { useMemo } from "react";

import { ListSearch, ListToolbar, NoMatches, useListSearch, ViewTabs } from "@/components/app/agentic/list-toolbar";

import { useCompany } from "@/components/app/company";
import { FileText, Plus } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { moment, usd, type InvoiceStateId } from "@/lib/app/finance";
import { EmptyState } from "@/components/app/agentic";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { FinanceNav } from "./finance-screen";
import { Amount, StateBadge } from "./kit";

const FILTERS = [
  { id: "all", label: "All" },
  { id: "outstanding", label: "Outstanding" },
  { id: "overdue", label: "Overdue" },
  { id: "drafts", label: "Drafts" },
  { id: "paid", label: "Paid" },
  { id: "void", label: "Void" },
] as const;
type Filter = (typeof FILTERS)[number]["id"];

const EMPTY_WORDS: Record<Filter, string> = {
  all: "Invoices you create will be listed here.",
  outstanding: "No customer owes you anything on an issued invoice.",
  overdue: "Nothing is past due.",
  drafts: "No drafts waiting.",
  paid: "No invoices have been paid in full yet.",
  void: "No invoices have been voided.",
};

export function InvoicesTab({ nav }: { nav: FinanceNav & { set: (c: Record<string, string | null>, push?: boolean) => void } }) {
  const { companyId, timezone } = useCompany();
  const filter = (FILTERS.find((f) => f.id === nav.filter)?.id ?? "all") as Filter;
  const data = useQuery(api.finance.invoices, { companyId, filter });
  const [search, setSearch] = useListSearch();
  const rows = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return (data?.rows ?? []).filter((row) => !needle || row.customer.toLowerCase().includes(needle) || (row.number ?? "draft").toLowerCase().includes(needle));
  }, [data, search]);
  const owed = rows.filter((r) => r.balanceCents > 0 && r.state !== "draft").reduce((s, r) => s + r.balanceCents, 0);

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <ListToolbar
        views={<ViewTabs label="Show invoices" value={filter} onChange={(id) => nav.set({ filter: id === "all" ? null : id })} views={FILTERS.map((f) => ({ id: f.id, label: f.label, count: data?.counts[f.id] }))} />}
        search={<ListSearch label="Search invoices" placeholder="Customer or invoice number" value={search} onChange={setSearch} />}
      />

      {data && data.stripe.state !== "active" && data.stripe.state !== "not_available" ? (
        <p className="rounded-xl border border-border bg-muted/40 px-3.5 py-2.5 text-sm text-muted-foreground">
          Customers can&apos;t pay by card until Stripe is set up. You can still issue invoices, share them, and record payments you receive.
        </p>
      ) : null}

      <section className="overflow-hidden rounded-2xl border border-border bg-card" aria-label="Invoices">
        {!data ? (
          <div className="grid gap-2 p-4">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-12 rounded-lg" />
            ))}
          </div>
        ) : rows.length === 0 && search.trim() ? (
          <NoMatches inline detail={`No ${filter === "all" ? "" : `${FILTERS.find((f) => f.id === filter)?.label.toLowerCase()} `}invoice matches "${search.trim()}". Search covers the customer and the invoice number.`} onClear={() => setSearch("")} />
        ) : rows.length === 0 ? (
          <EmptyState inline icon={FileText} art={filter === "all" ? "pricing" : undefined} title={filter === "all" ? "No invoices yet" : "No invoices here"} detail={EMPTY_WORDS[filter]} action={filter === "all" ? (
                                        <Button onClick={nav.newInvoice}>
                                          <Plus aria-hidden />
                                          New invoice
                                        </Button>
                                      ) : undefined} />
        ) : (
          <>
            {/* Desk: a table. Phone: one card per invoice, the same facts in the same order. */}
            <table className="hidden w-full text-sm md:table">
              <thead className="border-b border-border bg-muted/40 text-left text-xs text-muted-foreground">
                <tr>
                  <th scope="col" className="px-5 py-2.5 font-medium">Invoice</th>
                  <th scope="col" className="px-3 py-2.5 font-medium">Customer</th>
                  <th scope="col" className="px-3 py-2.5 font-medium">Status</th>
                  <th scope="col" className="px-3 py-2.5 font-medium">Due</th>
                  <th scope="col" className="px-3 py-2.5 text-right font-medium">Total</th>
                  <th scope="col" className="px-5 py-2.5 text-right font-medium">Balance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {rows.map((row) => (
                  <tr key={row.id} className="cursor-pointer transition-colors hover:bg-muted/40" onClick={() => nav.openInvoice(row.id)}>
                    <td className="px-5 py-3">
                      <button type="button" onClick={(e) => (e.stopPropagation(), nav.openInvoice(row.id))} className="font-medium text-strong tabular-nums underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500">
                        {row.number ?? "Draft"}
                      </button>
                      {row.hasDeposit ? <span className="ml-2 text-xs text-muted-foreground">with deposit</span> : null}
                    </td>
                    <td className="max-w-56 truncate px-3 py-3 text-strong">{row.customer}</td>
                    <td className="px-3 py-3">
                      <StateBadge state={row.state as InvoiceStateId} words={row.stateWords} />
                    </td>
                    <td className={cn("px-3 py-3 tabular-nums", row.state === "overdue" ? "font-medium text-destructive-foreground" : "text-muted-foreground")}>{row.dueAt ? moment(row.dueAt, timezone) : "—"}</td>
                    <td className="px-3 py-3 text-right">
                      <Amount cents={row.totalCents} muted />
                    </td>
                    <td className="px-5 py-3 text-right">
                      {row.state === "draft" || row.state === "void" ? <span className="text-muted-foreground">—</span> : <Amount cents={row.balanceCents} className="font-medium" />}
                      {row.processingCents ? <span className="block text-xs text-muted-foreground">{usd(row.processingCents)} processing</span> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <ul className="divide-y divide-border md:hidden">
              {rows.map((row) => (
                <li key={row.id}>
                  <button type="button" onClick={() => nav.openInvoice(row.id)} className="grid w-full gap-1.5 px-4 py-3.5 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500">
                    <span className="flex items-center justify-between gap-3">
                      <span className="truncate text-sm font-medium text-strong">{row.customer}</span>
                      {row.state === "draft" || row.state === "void" ? <Amount cents={row.totalCents} muted className="text-sm" /> : <Amount cents={row.balanceCents} className="text-sm font-semibold" />}
                    </span>
                    <span className="flex items-center justify-between gap-3">
                      <span className="text-xs text-muted-foreground tabular-nums">
                        {row.number ?? "Draft"}
                        {row.dueAt ? ` · due ${moment(row.dueAt, timezone)}` : ""}
                      </span>
                      <StateBadge state={row.state as InvoiceStateId} words={row.stateWords} />
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            {owed > 0 ? (
              <p className="flex justify-between border-t border-border bg-muted/30 px-4 py-2.5 text-sm sm:px-5">
                <span className="text-muted-foreground">Still owed on {rows.length === 1 ? "this invoice" : "these invoices"}</span>
                <Amount cents={owed} className="font-semibold" />
              </p>
            ) : null}
          </>
        )}
      </section>
    </div>
  );
}
