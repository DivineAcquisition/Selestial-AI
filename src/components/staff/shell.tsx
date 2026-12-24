"use client";

import { useQuery } from "convex/react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { UserMenu } from "@/components/auth/user-menu";
import { LogoMark } from "@/components/brand/logo";
import { AlertTriangle, ArrowUpRight, Building2, ClipboardList, Menu, Search } from "@/components/icons";
import { Sheet, SheetPopup, SheetTitle } from "@/components/ui/sheet";
import { JumpDialog, JumpList, matches, useJumpKey, type JumpResult } from "@/components/staff/jump";
import { activeStaffItem, groupOf, HQ_LINK, STAFF_NAV, STAFF_NAV_ITEMS, type CountKey, type StaffNavItem } from "@/components/staff/nav";
import { cn } from "@/lib/utils";

import { api } from "../../../convex/_generated/api";

export type StaffRole = "admin" | "support" | "reviewer" | "growth";
export type StaffMe = { role: StaffRole; name: string; email: string; capabilities: string[] };

const ROLE_LABEL: Record<StaffRole, string> = { admin: "Admin", support: "Support", reviewer: "Reviewer", growth: "Growth" };
const OPEN_REQUEST = new Set(["received", "verifying", "in_progress", "waiting_on_requester", "routed_to_business"]);

/**
 * What is waiting in each staff queue. Every count comes from the same queries the queue pages read, so
 * Convex shares one subscription per query however many places show the number. Undefined while loading:
 * no badge is shown, never a guessed one.
 */
export function useStaffCounts(): Partial<Record<CountKey, number>> {
  const args = {};
  const overview = useQuery(api.operations.overview, args);
  const requests = useQuery(api.requests.queue, args);
  const texting = useQuery(api.texting.queue, args);
  const messaging = useQuery(api.messagingFunds.attention, args);
  const unpaid = useQuery(api.billingLock.lockedAccounts, args);
  const agents = useQuery(api.agentAccess.requests, args);
  const support = useQuery(api.supportDesk.counts, args);
  return {
    incidents: overview ? (overview.byState.needs_staff ?? 0) : undefined,
    // Null for staff without the support role: no badge.
    support: support ? support.needsStaff + support.inbox : undefined,
    requests: requests?.filter((row) => OPEN_REQUEST.has(row.status)).length,
    texting: texting?.filter((row) => row.status === "requested").length,
    messaging: messaging?.length,
    unpaid: unpaid?.length,
    agentRequests: agents?.filter((row) => row.status === "requested").length,
  };
}

/**
 * The frame every staff page sits in: a grouped sidebar (a drawer on a phone), a top bar, and the jump menu.
 * The Growth role works in HQ only (src/components/hq/shell.tsx) and is sent there: the server refuses it every
 * function behind these pages.
 */
export function StaffShell({ me, children }: { me: StaffMe; children: React.ReactNode }) {
  const elsewhere = me.role === "growth";
  useEffect(() => {
    if (elsewhere) window.location.replace(HQ_LINK);
  }, [elsewhere]);
  return elsewhere ? <main className="min-h-dvh bg-muted/50" aria-busy="true" aria-label="Opening HQ" /> : <Console me={me}>{children}</Console>;
}

function Console({ me, children }: { me: StaffMe; children: React.ReactNode }) {
  const pathname = usePathname();
  const [drawer, setDrawer] = useState(false);
  const [jump, setJump] = useState(false);
  const counts = useStaffCounts();
  const item = activeStaffItem(pathname);
  const group = item ? groupOf(item) : undefined;
  const toggleJump = useCallback(() => setJump((open) => !open), []);
  useJumpKey(toggleJump);

  return (
    <div className="flex min-h-dvh bg-muted/50">
      <aside aria-label="Staff navigation" className="sticky top-0 hidden h-dvh w-64 shrink-0 border-r border-border bg-card lg:block">
        <StaffSidebar me={me} counts={counts} pathname={pathname} />
      </aside>

      <Sheet open={drawer} onOpenChange={setDrawer}>
        <SheetPopup side="left" className="max-w-[min(18rem,calc(100vw-3rem))] bg-card" showCloseButton={false}>
          <SheetTitle className="sr-only">Staff navigation</SheetTitle>
          {drawer ? <StaffSidebar me={me} counts={counts} pathname={pathname} onNavigate={() => setDrawer(false)} /> : null}
        </SheetPopup>
      </Sheet>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-header flex h-14 items-center gap-2 border-b border-border bg-background/85 px-3 backdrop-blur sm:px-6">
          <button type="button" onClick={() => setDrawer(true)} aria-label="Open navigation" className="-ml-1 inline-flex size-10 shrink-0 items-center justify-center rounded-lg text-strong hover:bg-muted focus-visible:outline-2 focus-visible:outline-brand-500 lg:hidden">
            <Menu className="size-5" aria-hidden />
          </button>
          <nav aria-label="Breadcrumb" className="min-w-0">
            <ol className="flex min-w-0 items-center gap-1.5 text-sm">
              {group && group.id !== "home" ? (
                <li className="hidden shrink-0 text-muted-foreground sm:block">
                  {group.label}
                  <span aria-hidden className="ml-1.5 text-muted-foreground/60">
                    /
                  </span>
                </li>
              ) : null}
              <li className="truncate font-semibold text-strong" aria-current="page">
                {item?.label ?? "Staff"}
              </li>
            </ol>
          </nav>
          <div className="ml-auto flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => setJump(true)}
              className="flex h-9 items-center gap-2 rounded-lg border border-border bg-card px-2.5 text-sm text-muted-foreground hover:border-brand-500/45 hover:text-strong focus-visible:outline-2 focus-visible:outline-brand-500 sm:w-60"
              aria-label="Jump to a page, request or company"
            >
              <Search className="size-4" aria-hidden />
              <span className="hidden flex-1 text-left sm:inline">Jump to…</span>
              <kbd className="hidden rounded border border-border bg-muted px-1.5 font-sans text-[11px] text-muted-foreground sm:inline">⌘K</kbd>
            </button>
            <SystemPill />
            <span className={cn("hidden rounded-md px-2 py-1 text-xs font-semibold md:inline", me.role === "admin" ? "bg-brand-950 text-brand-300" : "bg-muted text-muted-foreground")}>{ROLE_LABEL[me.role]}</span>
            <UserMenu />
          </div>
        </header>
        <main className="mx-auto w-full max-w-7xl flex-1 px-3 pt-6 pb-16 sm:px-6 lg:px-8">{children}</main>
      </div>

      <JumpDialog open={jump} onClose={() => setJump(false)}>
        <Jump onClose={() => setJump(false)} counts={counts} />
      </JumpDialog>
    </div>
  );
}

/** Whether monitoring is running and alerts reach people. Leads to Operations either way. */
function SystemPill() {
  const overview = useQuery(api.operations.overview, {});
  if (overview === undefined) return null;
  const healthy = overview.monitoringHealthy && overview.alerts.delivering;
  return (
    <Link
      href="/staff/operations"
      className={cn(
        "hidden h-9 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium focus-visible:outline-2 focus-visible:outline-brand-500 md:inline-flex",
        healthy ? "border-border bg-card text-muted-foreground hover:text-strong" : "border-warning/50 bg-warning/10 text-warning-foreground",
      )}
    >
      {healthy ? <span aria-hidden className="size-2 rounded-full bg-success shadow-[0_0_0_3px_color-mix(in_srgb,var(--color-success)_20%,transparent)]" /> : <AlertTriangle className="size-3.5" aria-hidden />}
      {healthy ? "Monitoring normal" : !overview.alerts.delivering ? "Alerts not delivered" : "Checks need a look"}
    </Link>
  );
}

function CountBadge({ value, active }: { value: number | undefined; active: boolean }) {
  if (!value) return null;
  return <span className={cn("ml-auto rounded-md px-1.5 py-px text-[11px] font-semibold tabular-nums", active ? "bg-brand-500 text-white" : "bg-warning/15 text-warning-foreground")}>{value > 99 ? "99+" : value}</span>;
}

function StaffSidebar({ me, counts, pathname, onNavigate }: { me: StaffMe; counts: Partial<Record<CountKey, number>>; pathname: string; onNavigate?: () => void }) {
  const active = activeStaffItem(pathname);
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    scroller.current?.querySelector<HTMLElement>('[aria-current="page"]')?.scrollIntoView({ block: "nearest" });
  }, [pathname]);
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-14 shrink-0 items-center gap-2.5 border-b border-border px-4">
        <Link href="/staff" onClick={onNavigate} className="flex min-w-0 items-center gap-2.5 rounded-lg focus-visible:outline-2 focus-visible:outline-brand-500">
          <LogoMark className="size-7" />
          <span className="min-w-0">
            <span className="block font-heading text-[0.9375rem] leading-tight text-strong">Selestial</span>
            <span className="block text-[10px] font-semibold tracking-[0.16em] text-brand-300 uppercase">Admin console</span>
          </span>
        </Link>
      </div>
      <nav aria-label="Staff" className="min-h-0 flex-1">
        <div ref={scroller} className="flex h-full flex-col gap-5 overflow-y-auto overscroll-contain px-3 py-4">
          {STAFF_NAV.map((group) => (
            <section key={group.id} aria-label={group.label} className="grid gap-1">
              {group.id !== "home" ? <h2 className="px-2 pb-0.5 text-[10.5px] font-semibold tracking-[0.14em] text-muted-foreground uppercase">{group.label}</h2> : null}
              <ul className="grid gap-0.5">
                {group.items.map((item) => {
                  const on = active?.href === item.href;
                  const Icon = item.icon;
                  return (
                    <li key={item.href}>
                      <Link
                        href={item.href}
                        onClick={onNavigate}
                        aria-current={on ? "page" : undefined}
                        className={cn(
                          "relative flex min-h-9 items-center gap-2.5 rounded-lg px-2 py-1.5 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500",
                          on ? "bg-brand-950 text-brand-300" : "text-muted-foreground hover:bg-muted hover:text-strong",
                        )}
                      >
                        {on ? <span aria-hidden className="absolute top-1.5 bottom-1.5 -left-3 w-[3px] rounded-r-full bg-brand-500" /> : null}
                        <Icon className="size-[18px] shrink-0" aria-hidden />
                        <span className="min-w-0 flex-1 truncate">{item.label}</span>
                        {item.count ? <CountBadge value={counts[item.count]} active={on} /> : null}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      </nav>
      <div className="shrink-0 border-t border-border px-3 py-2">
        {/* A plain link: HQ answers on its own host (src/lib/hosts.ts), so this is a page load. */}
        <a href={HQ_LINK} className="flex min-h-9 items-center gap-2.5 rounded-lg px-2 py-1.5 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-strong focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500">
          <span className="min-w-0 flex-1 truncate">Open HQ for sales</span>
          <ArrowUpRight className="size-4 shrink-0" aria-hidden />
        </a>
      </div>
      <div className="shrink-0 border-t border-border px-4 py-3">
        <p className="truncate text-sm font-medium text-strong">{me.name || me.email}</p>
        <p className="truncate text-xs text-muted-foreground">
          {ROLE_LABEL[me.role]} · {me.email}
        </p>
      </div>
    </div>
  );
}

// ── Jump menu (⌘K) ───────────────────────────────────────────────────────────────────────────────

/**
 * Pages, requests by reference or email, and companies by name, from one box. Companies are looked up only
 * once two letters are typed (the same search the Companies page uses).
 */
function Jump({ onClose, counts }: { onClose: () => void; counts: Partial<Record<CountKey, number>> }) {
  const [query, setQuery] = useState("");
  const trimmed = query.trim();
  const requests = useQuery(api.requests.queue, {});
  const companies = useQuery(api.requests.findCompanies, trimmed.length >= 2 ? { search: trimmed } : "skip");

  const results = useMemo<JumpResult[]>(() => {
    const pages: JumpResult[] = STAFF_NAV_ITEMS.filter((item: StaffNavItem) => !trimmed || matches(trimmed, item.label, item.hint, item.keywords, groupOf(item)?.label)).map((item) => ({
      key: `page:${item.href}`,
      group: "Pages",
      label: item.label,
      hint: item.hint,
      href: item.href,
      icon: item.icon,
      trailing: item.count && counts[item.count] ? <span className="rounded-md bg-warning/15 px-1.5 text-[11px] font-semibold text-warning-foreground tabular-nums">{counts[item.count]}</span> : null,
    }));
    if (!trimmed) return pages;
    const requestRows: JumpResult[] = (requests ?? [])
      .filter((row) => matches(trimmed, row.reference, row.requester.email, row.requester.name, row.businessName))
      .slice(0, 5)
      .map((row) => ({ key: `request:${row.id}`, group: "Requests", label: row.reference, hint: row.requester.email, href: `/staff/requests/${row.id}`, icon: ClipboardList }));
    const companyRows: JumpResult[] = (companies ?? []).slice(0, 6).map((company) => ({
      key: `company:${company.id}`,
      group: "Companies",
      label: company.name,
      hint: "Registration, suspension, support session",
      href: `/staff/companies?company=${company.id}&q=${encodeURIComponent(company.name)}`,
      icon: Building2,
    }));
    return [...pages, ...requestRows, ...companyRows];
  }, [trimmed, requests, companies, counts]);

  return <JumpList query={query} onQuery={setQuery} results={results} searching={trimmed.length >= 2 && companies === undefined} label="Search pages, requests and companies" placeholder="Search pages, request references, emails, companies…" onClose={onClose} />;
}
