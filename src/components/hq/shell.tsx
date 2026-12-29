"use client";

/**
 * HQ's shell: Selestial's own business workspace, on its own host (docs/hq/00-architecture.md). It wears the signed-in
 * app's look, Violet Glass, by carrying the same marker the company workspace's shell does (`data-operator`,
 * docs/design-system/04-violet-glass.md), and draws its sidebar with the same rows (nav-row.ts).
 *
 * Reached through the staff gate (src/components/staff/gate.tsx): the same sign-in and second factor as the admin
 * console. What it shows is a courtesy; every read and write is checked again on the server.
 */
import { useQuery } from "convex/react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";

import { heading, linked, current, MARK, row } from "@/components/app/nav-row";
import { UserMenu } from "@/components/auth/user-menu";
import { LogoMark } from "@/components/brand/logo";
import { ADMIN_LINK, activeHqItem, groupOfHqItem, HQ_HOME, navFor, type HqNavGroup } from "@/components/hq/nav";
import { SendingControl, StoppedBanner } from "@/components/hq/sales/shared";
import { ArrowUpRight, Menu, Search, Users } from "@/components/icons";
import { JumpDialog, JumpList, matches, useJumpKey, type JumpResult } from "@/components/staff/jump";
import type { StaffMe, StaffRole } from "@/components/staff/shell";
import { ThemePreferences, ThemeToggle } from "@/components/theme/preferences";
import { Sheet, SheetPopup, SheetTitle } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";

import { api } from "../../../convex/_generated/api";

const ROLE_LABEL: Record<StaffRole, string> = { admin: "Admin", support: "Support", reviewer: "Reviewer", growth: "Growth" };

const Me = createContext<StaffMe | null>(null);

/** Draws its page for Selestial admins; everyone else is told who can open it. The server refuses them either way. */
export function AdminsOnly({ children }: { children: React.ReactNode }) {
  const me = useContext(Me);
  if (me?.role === "admin") return <>{children}</>;
  return <Closed title="Only an admin can open this" body="Ask a Selestial admin if you need something from it." />;
}

function Closed({ title, body, children }: { title: string; body: string; children?: React.ReactNode }) {
  return (
    <div className="mx-auto grid max-w-md justify-items-center gap-2 py-24 text-center">
      <h1 className="text-lg font-semibold text-strong">{title}</h1>
      <p className="text-sm text-muted-foreground">{body}</p>
      {children}
    </div>
  );
}

export function HqShell({ me, children }: { me: StaffMe; children: React.ReactNode }) {
  const allowed = me.capabilities.includes("growth.read");
  const pathname = usePathname();
  const [drawer, setDrawer] = useState(false);
  const [jump, setJump] = useState(false);
  const toggleJump = useCallback(() => setJump((open) => !open), []);
  useJumpKey(toggleJump);
  // Sales messages and product news are stopped apart: the sales switch isn't drawn where it would seem to stop the news.
  const status = useQuery(api.growthSettings.status, allowed && pathname.startsWith(HQ_HOME) ? {} : "skip");
  const groups = useMemo(() => (allowed ? navFor(me) : []), [allowed, me]);
  const item = allowed ? activeHqItem(pathname) : null;
  const group = item ? groupOfHqItem(item) : undefined;

  return (
    <Me.Provider value={me}>
      <ThemePreferences />
      <div data-app-text data-operator className="glass-canvas flex min-h-dvh">
        <aside aria-label="HQ navigation" className="sticky top-0 hidden h-dvh w-(--app-sidebar-width) glass-nav shrink-0 overflow-hidden border-r lg:block">
          <HqSidebar me={me} groups={groups} pathname={pathname} />
        </aside>

        <Sheet open={drawer} onOpenChange={setDrawer}>
          <SheetPopup side="left" className="glass-nav-solid max-w-[min(19rem,calc(100vw-3rem))]" showCloseButton={false}>
            <SheetTitle className="sr-only">HQ navigation</SheetTitle>
            {drawer ? <HqSidebar me={me} groups={groups} pathname={pathname} onNavigate={() => setDrawer(false)} /> : null}
          </SheetPopup>
        </Sheet>

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-header flex h-(--app-header-height) items-center gap-2 glass-bar border-b px-app-gutter">
            <button type="button" onClick={() => setDrawer(true)} aria-label="Open navigation" className="-ml-1 inline-flex size-10 shrink-0 items-center justify-center rounded-lg text-strong hover:bg-muted focus-visible:outline-2 focus-visible:outline-brand-500 lg:hidden">
              <Menu className="size-5" aria-hidden />
            </button>
            <p className="flex min-w-0 items-center gap-1.5 text-sm">
              {group ? (
                <span className="hidden shrink-0 text-muted-foreground sm:inline">
                  {group.label}
                  <span aria-hidden className="ml-1.5 text-muted-foreground/60">
                    /
                  </span>
                </span>
              ) : null}
              <span className="truncate font-semibold text-strong">{item?.label ?? "HQ"}</span>
            </p>
            <div className="ml-auto flex shrink-0 items-center gap-1.5 sm:gap-2">
              {status ? <SendingControl status={status} className="hidden md:flex" /> : null}
              {allowed ? (
                <button type="button" onClick={() => setJump(true)} aria-label="Jump to a page or contact" className="glass-control inline-flex h-9 items-center gap-2 px-3 text-sm text-muted-foreground hover:text-strong focus-visible:outline-2 focus-visible:outline-brand-500">
                  <Search className="size-4" aria-hidden />
                  <span className="hidden xl:inline">Jump to…</span>
                  <kbd className="hidden rounded border border-border bg-muted px-1.5 font-sans text-[11px] xl:inline">⌘K</kbd>
                </button>
              ) : null}
              <ThemeToggle className="max-sm:hidden" />
              <UserMenu />
            </div>
          </header>
          <main className="@container/main mx-auto w-full max-w-(--app-width-wide) flex-1 px-app-gutter pt-5 pb-16 sm:pt-6">
            {allowed ? (
              <div className="grid gap-5 [&>*]:min-w-0">
                {status && !status.stopped ? <SendingControl status={status} className="justify-between md:hidden" /> : null}
                {status ? <StoppedBanner status={status} /> : null}
                {children}
              </div>
            ) : (
              <Closed title="HQ is for the sales team" body="Your staff role doesn’t open Selestial’s own sales work. Ask an admin to change it under Admin console › Staff.">
                <a href={ADMIN_LINK.href} className="mt-2 text-sm font-medium text-brand-600 underline-offset-4 hover:underline">
                  Go to the admin console
                </a>
              </Closed>
            )}
          </main>
        </div>

        {allowed ? (
          <JumpDialog open={jump} onClose={() => setJump(false)}>
            <Jump groups={groups} onClose={() => setJump(false)} />
          </JumpDialog>
        ) : null}
      </div>
    </Me.Provider>
  );
}

function HqSidebar({ me, groups, pathname, onNavigate }: { me: StaffMe; groups: HqNavGroup[]; pathname: string; onNavigate?: () => void }) {
  const active = activeHqItem(pathname);
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    scroller.current?.querySelector<HTMLElement>('[aria-current="page"]')?.scrollIntoView({ block: "nearest" });
  }, [pathname]);
  const Admin = ADMIN_LINK.icon;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex min-h-16 shrink-0 items-center border-b border-border px-[1.125rem] py-3">
        <Link href={HQ_HOME} onClick={onNavigate} className="flex min-w-0 items-center gap-2.5 rounded-lg focus-visible:outline-2 focus-visible:outline-brand-500">
          <LogoMark className="size-7 shrink-0" />
          <span className="min-w-0">
            <span className="block text-sm leading-snug font-semibold text-strong">Selestial HQ</span>
            <span className="block text-2xs text-muted-foreground">Our own sales, growth and news</span>
          </span>
        </Link>
      </div>
      <nav aria-label="HQ" className="min-h-0 flex-1">
        <div ref={scroller} className="flex h-full flex-col gap-5 overflow-y-auto overscroll-contain px-3 pt-3 pb-3">
          {groups.map((group) => (
            <section key={group.id} aria-label={group.label} className="grid gap-1.5">
              <h2 className={heading}>{group.label}</h2>
              <ul className="grid gap-0.5">
                {group.items.map((item) => {
                  const on = active?.href === item.href;
                  const Icon = item.icon;
                  return (
                    <li key={item.href}>
                      <Link href={item.href} onClick={onNavigate} aria-current={on ? "page" : undefined} className={cn(row, on ? current : linked)}>
                        <span className={MARK}>
                          <Icon className={cn("size-[18px]", on && "text-state-selected-ink")} aria-hidden />
                        </span>
                        <span className="min-w-0 flex-1 truncate">{item.label}</span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      </nav>
      {me.role === "growth" ? null : (
        <div className="shrink-0 border-t border-border px-3 py-2">
          {/* A plain link: the admin console answers on its own host (src/lib/hosts.ts), so this is a page load. */}
          <a href={ADMIN_LINK.href} className={cn(row, linked)}>
            <span className={MARK}>
              <Admin className="size-[18px]" aria-hidden />
            </span>
            <span className="min-w-0 flex-1 truncate">{ADMIN_LINK.label}</span>
            <ArrowUpRight className="size-4 shrink-0" aria-hidden />
          </a>
        </div>
      )}
      <div className="shrink-0 border-t border-border px-[1.125rem] py-3">
        <p className="truncate text-sm font-medium text-strong">{me.name || me.email}</p>
        <p className="truncate text-xs text-muted-foreground">
          {ROLE_LABEL[me.role]} · {me.email}
        </p>
      </div>
    </div>
  );
}

/** Pages, and contacts by name, company, email or phone once two letters are typed. */
function Jump({ groups, onClose }: { groups: HqNavGroup[]; onClose: () => void }) {
  const [query, setQuery] = useState("");
  const trimmed = query.trim();
  const looking = trimmed.length >= 2;
  const contacts = useQuery(api.growth.search, looking ? { text: trimmed } : "skip");
  const results = useMemo<JumpResult[]>(() => {
    const pages = groups.flatMap((group) => group.items.filter((item) => !trimmed || matches(trimmed, item.label, item.hint, item.keywords, group.label)).map((item) => ({ key: `page:${item.href}`, group: "Pages", label: item.label, hint: item.hint, href: item.href, icon: item.icon })));
    const people = looking ? (contacts?.rows ?? []).slice(0, 8).map((contact) => ({ key: `contact:${contact.id}`, group: "Contacts", label: contact.title, hint: [contact.company, contact.email].filter((part) => part && part !== contact.title).join(" · ") || undefined, href: `/sales/contacts/${contact.id}`, icon: Users })) : [];
    return [...pages, ...people];
  }, [groups, trimmed, looking, contacts]);
  return <JumpList query={query} onQuery={setQuery} results={results} searching={looking && contacts === undefined} label="Search pages and contacts" placeholder="Search pages, names, companies, emails, phone numbers…" onClose={onClose} />;
}
