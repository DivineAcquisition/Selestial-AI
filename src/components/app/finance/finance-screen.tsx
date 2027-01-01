"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useLayoutEffect, useRef } from "react";

import { mayMoney, useCompany } from "@/components/app/company";
import { PageHeader } from "@/components/app/shell";
import { Plus, Settings } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { FINANCE_PATH, FINANCE_TABS, PERIODS, type FinanceTab, type PeriodId } from "@/lib/app/finance";
import { trayGroup, trayOn } from "@/components/ui/selection/tokens";
import { cn } from "@/lib/utils";

import type { Id } from "../../../../convex/_generated/dataModel";
import { ExpenseSheet, ExpensesTab } from "./expenses";
import { InvoiceSheet } from "./invoice-sheet";
import { InvoicesTab } from "./invoices";
import { ReviewSheet } from "./messages";
import { NewInvoiceDialog } from "./new-invoice";
import { OverviewTab } from "./overview";
import { StatementSheet } from "./statement";
import { pageOf } from "./pay/data";
import { TeamPay } from "./team-pay";

/**
 * Company → Finance. The cleaning company's own money: invoices, payments, balances, team pay and
 * expenses now; profitability as it is built. Not Selestial's subscription (Settings › Plan & usage).
 *
 * Which tab, filter and drawer are open lives in the address, so a link reopens the same view and the
 * browser's back button closes a drawer.
 */
export function FinanceScreen() {
  return (
    <Suspense fallback={<Skeleton className="h-[32rem] rounded-2xl" />}>
      <Finance />
    </Suspense>
  );
}

export type FinanceNav = {
  tab: FinanceTab;
  period: PeriodId;
  filter: string | null;
  openInvoice: (id: Id<"invoices">) => void;
  openStatement: (id: Id<"customers">) => void;
  showInvoices: (filter?: string) => void;
  showTeamPay: (filter?: string) => void;
  showExpenses: (filter?: string) => void;
  newInvoice: () => void;
};

export function useFinanceNav(): FinanceNav & { params: URLSearchParams; set: (changes: Record<string, string | null>, push?: boolean) => void } {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const set = useCallback(
    (changes: Record<string, string | null>, push = false) => {
      const next = new URLSearchParams(params.toString());
      for (const [key, value] of Object.entries(changes)) {
        if (value === null) next.delete(key);
        else next.set(key, value);
      }
      const url = `${pathname}${next.size ? `?${next}` : ""}`;
      if (push) router.push(url, { scroll: false });
      else router.replace(url, { scroll: false });
    },
    [params, pathname, router],
  );
  const tabParam = params.get("tab");
  const tab = (FINANCE_TABS.find((t) => t.id === tabParam && t.built)?.id ?? "overview") as FinanceTab;
  const periodParam = params.get("period");
  const period = (PERIODS.find((p) => p.id === periodParam)?.id ?? "this_month") as PeriodId;
  return {
    params,
    set,
    tab,
    period,
    filter: params.get("filter"),
    openInvoice: (id) => set({ invoice: id, customer: null }, true),
    openStatement: (id) => set({ customer: id, invoice: null }, true),
    showInvoices: (filter) => set({ tab: "invoices", filter: filter ?? null, invoice: null }, true),
    showTeamPay: (filter) => set({ tab: "team-pay", filter: filter ?? null, view: filter ? "check" : null, invoice: null }, true),
    showExpenses: (filter) => set({ tab: "expenses", filter: filter ?? null, invoice: null }, true),
    newInvoice: () => set({ new: "1" }, true),
  };
}

function Finance() {
  const company = useCompany();
  const owner = company.role === "owner";
  const nav = useFinanceNav();
  if (!mayMoney(company, "read")) {
    return (
      <>
        <PageHeader title="Revenue" />
        <div className="rounded-2xl border border-dashed border-border bg-card px-5 py-10 text-center">
          <p className="text-base font-semibold text-strong">Revenue isn&rsquo;t part of your work here</p>
          <p className="mx-auto mt-1.5 max-w-md text-sm text-muted-foreground">Invoices, payments and balances are for the Owner, and anyone they give Revenue to. Ask them if you need something from here.</p>
        </div>
      </>
    );
  }
  const invoiceId = nav.params.get("invoice") as Id<"invoices"> | null;
  const customerId = nav.params.get("customer") as Id<"customers"> | null;
  const expenseId = nav.params.get("expense") as Id<"expenses"> | null;
  // Team Pay opens with its own answer, and its own pages have their own way back: the row of sections is on its front page only.
  if (nav.tab === "team-pay" && owner)
    return (
      <>
        {pageOf(nav.params) === "home" ? <div className="mx-auto mb-5 w-full max-w-[77.5rem]"><Tabs active={nav.tab} owner={owner} onPick={(tab) => nav.set({ tab: tab === "overview" ? null : tab, filter: null }, true)} /></div> : null}
        <TeamPay nav={nav} />
      </>
    );
  return (
    <>
      <PageHeader
        title="Revenue"
        lead={owner ? "What you earned, what you're owed, and what's waiting on you. Your company's money, kept apart from your Selestial plan." : "You can prepare invoices and record payments and expenses. The Owner sends invoices, gives refunds and pays the team."}
        actions={
          <>
            {owner ? <Link href={`${FINANCE_PATH}/setup`} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border bg-card px-3 text-sm font-medium text-strong hover:border-brand-500/50 focus-visible:outline-2 focus-visible:outline-brand-500">
              <Settings className="size-4" aria-hidden />
              Payments setup
            </Link> : null}
            <Button variant="default" onClick={nav.newInvoice}>
              <Plus aria-hidden />
              New invoice
            </Button>
          </>
        }
      />
      <Tabs active={nav.tab === "team-pay" ? "overview" : nav.tab} owner={owner} onPick={(tab) => nav.set({ tab: tab === "overview" ? null : tab, filter: null }, true)} />
      <div className="mt-5">{nav.tab === "invoices" ? <InvoicesTab nav={nav} /> : nav.tab === "expenses" ? <ExpensesTab nav={nav} /> : <OverviewTab nav={nav} />}</div>
      <InvoiceSheet invoiceId={invoiceId} onClose={() => nav.set({ invoice: null })} onOpenStatement={nav.openStatement} />
      <StatementSheet customerId={invoiceId ? null : customerId} onClose={() => nav.set({ customer: null })} onOpenInvoice={nav.openInvoice} />
      {owner ? <ReviewSheet open={nav.params.get("queue") === "1" && !invoiceId} onClose={() => nav.set({ queue: null })} onOpenInvoice={(id) => nav.set({ queue: null, invoice: id }, true)} /> : null}
      <ExpenseSheet expenseId={expenseId} onClose={() => nav.set({ expense: null })} />
      <NewInvoiceDialog open={nav.params.get("new") === "1"} onClose={() => nav.set({ new: null })} onCreated={(id) => nav.set({ new: null, invoice: id, tab: "invoices" })} />
    </>
  );
}

/** Sections are buttons that say which one is open; sections still being built say "Soon" and do nothing. */
function Tabs({ active, owner, onPick }: { active: FinanceTab; owner: boolean; onPick: (tab: FinanceTab) => void }) {
  const row = useRef<HTMLElement>(null);
  // On a phone the row is wider than the page: the open section is brought into view, sideways only.
  useLayoutEffect(() => {
    const nav = row.current, tab = nav?.querySelector("[aria-current=page]");
    if (!nav || !tab) return;
    const at = tab.getBoundingClientRect(), room = nav.getBoundingClientRect();
    nav.scrollLeft += at.left - room.left - (room.width - at.width) / 2;
  }, [active]);
  return (
    <nav ref={row} aria-label="Revenue sections" className="overflow-x-auto overscroll-x-contain [scrollbar-width:none] max-sm:[mask-image:linear-gradient(to_right,black_85%,transparent)] [&::-webkit-scrollbar]:hidden">
      <div className={cn(trayGroup, "max-w-none flex-nowrap min-w-full sm:min-w-0")}>
        {FINANCE_TABS.filter((tab) => owner || tab.id !== "team-pay").map((tab) =>
          tab.built ? (
            <button
              key={tab.id}
              type="button"
              aria-current={active === tab.id ? "page" : undefined}
              onClick={() => onPick(tab.id)}
              className={cn(
                "inline-flex h-9 shrink-0 items-center rounded-[var(--tray-item-radius,calc(var(--radius)*0.8))] px-3 text-sm font-medium whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-brand-500",
                active === tab.id ? trayOn : "text-muted-foreground hover:text-strong",
              )}
            >
              {tab.label}
            </button>
          ) : (
            <span key={tab.id} title="Not built yet" className="inline-flex h-9 shrink-0 cursor-not-allowed items-center gap-1.5 rounded-lg px-3 text-sm whitespace-nowrap text-fg-tertiary">
              {tab.label}
              <span className="rounded border border-border px-1 text-xs font-medium">Soon</span>
            </span>
          ),
        )}
      </div>
    </nav>
  );
}
