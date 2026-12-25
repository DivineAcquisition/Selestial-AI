"use client";

/**
 * The documentation's frame: a compact sticky header with the audience switch and search, a collapsible sidebar
 * (a drawer on phones), and the reading area. The audience follows the address: /developers… is the Developers
 * view, everything else the Using Selestial view; the switch changes the sidebar, the search suggestions and the
 * featured guides together.
 *
 * Search runs in the browser over the published index the server sent (only published, public pages: no account
 * data ever reaches it). A search with no results sends one count with the query scrubbed on the server
 * (convex/docs.ts cleanQuery); nothing else typed is sent anywhere.
 */
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";

import { recordDocSignal } from "@/app/docs-actions";
import { Logo } from "@/components/brand/logo";
import { ChevronDown, Menu, PanelLeftIcon, Search, X } from "@/components/icons";
import { trayGroup, trayOn } from "@/components/ui/selection/tokens";
import { FooterTown, footerSky } from "@/components/marketing/town-art";
import { cn } from "@/lib/utils";

import { searchPages, type SearchEntry } from "../../../convex/lib/docs/search";
import { AUDIENCE_INFO, type DocAudience } from "../../../convex/lib/docs/model";

export type NavPage = { id: string; title: string; path: string };
export type NavCollection = { id: string; title: string; pages: NavPage[] };
export type DocsNav = Record<DocAudience, NavCollection[]>;

const focusRing = "outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 focus-visible:ring-offset-background";

/** What the search box offers before anything is typed, per audience. Only published pages are shown. */
const SUGGESTED: Record<DocAudience, string[]> = {
  product: ["setup-company", "help-activate-first-agent", "docs-approvals", "help-agent-controls", "docs-get-help"],
  developers: ["api-overview", "api-authentication", "api-webhooks", "dev-google-lead-forms", "dev-import-formats"],
};

export function audienceOf(pathname: string): DocAudience {
  return pathname === "/developers" || pathname.startsWith("/developers/") ? "developers" : "product";
}

export function DocsShell({ nav, index, children }: { nav: DocsNav; index: SearchEntry[]; children: React.ReactNode }) {
  const pathname = usePathname() ?? "/using-selestial";
  const audience = audienceOf(pathname);
  const [searchOpen, setSearchOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setSearchOpen(true);
      } else if (event.key === "/" && !searchOpen && !(event.target instanceof HTMLElement && event.target.closest("input, textarea, [contenteditable]"))) {
        event.preventDefault();
        setSearchOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [searchOpen]);

  // A new page closes the drawer.
  const [drawerPath, setDrawerPath] = useState(pathname);
  if (drawerPath !== pathname) {
    setDrawerPath(pathname);
    setDrawerOpen(false);
  }

  return (
    <div data-site-glass className="glass-canvas min-h-screen">
      <a href="#content" className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[60] focus:inline-flex focus:h-9 focus:items-center focus:rounded-lg focus:bg-primary focus:px-3.5 focus:text-[13px] focus:font-medium focus:text-primary-foreground">
        Skip to content
      </a>
      <header className="sticky top-0 z-40 glass-bar border-b">
        <div className="mx-auto flex h-14 max-w-[1440px] items-center gap-3 px-3 sm:px-5">
          <button type="button" onClick={() => setDrawerOpen(true)} className={cn("inline-flex size-9 items-center justify-center rounded-lg text-strong hover:bg-muted lg:hidden", focusRing)} aria-label="Open navigation">
            <Menu className="size-5" aria-hidden />
          </button>
          <Link href={AUDIENCE_INFO[audience].path} className={cn("flex shrink-0 items-center gap-2 rounded-md", focusRing)} aria-label="Selestial documentation home">
            <Logo className="[&_svg:first-child]:h-6" />
            <span className="hidden rounded-md bg-brand-950 px-1.5 py-0.5 text-xs font-semibold text-brand-300 sm:inline">Docs</span>
          </Link>
          <AudienceSwitch audience={audience} className="ml-2 hidden md:flex" />
          <div className="ml-auto flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              className={cn("inline-flex h-9 items-center gap-2 rounded-lg border border-border bg-background px-2.5 text-sm text-muted-foreground hover:border-brand-500/40 sm:w-60 lg:w-72", focusRing)}
              aria-label="Search the documentation"
            >
              <Search className="size-4 shrink-0" aria-hidden />
              <span className="hidden sm:inline">Search docs</span>
              <kbd className="ml-auto hidden rounded border border-border bg-card px-1.5 font-sans text-[11px] text-muted-foreground sm:inline">Ctrl K</kbd>
            </button>
            <nav aria-label="More" className="hidden items-center gap-1 xl:flex">
              <HeaderLink href="/walkthroughs" active={pathname.startsWith("/walkthroughs")}>
                Walkthroughs
              </HeaderLink>
              <HeaderLink href="/changelog" active={pathname.startsWith("/changelog")}>
                Changelog
              </HeaderLink>
            </nav>
            <a href="/app" className={cn("hidden h-9 items-center icon-gradient rounded-lg px-3 text-sm font-medium sm:inline-flex", focusRing)}>
              Open Selestial
            </a>
          </div>
        </div>
        <div className="border-t border-border px-3 py-2 md:hidden">
          <AudienceSwitch audience={audience} className="flex" />
        </div>
      </header>

      <div className="mx-auto flex max-w-[1440px]">
        <aside className={cn("sticky top-14 hidden h-[calc(100vh-3.5rem)] shrink-0 border-r border-border lg:block", collapsed ? "w-12" : "w-72")} aria-label="Documentation">
          <div className="flex h-full flex-col">
            <div className={cn("flex items-center px-2 pt-3", collapsed ? "justify-center" : "justify-end")}>
              <button type="button" onClick={() => setCollapsed((value) => !value)} className={cn("inline-flex size-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-strong", focusRing)} aria-label={collapsed ? "Show navigation" : "Hide navigation"} aria-expanded={!collapsed}>
                <PanelLeftIcon className="size-4" aria-hidden />
              </button>
            </div>
            {collapsed ? null : (
              <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-8">
                <Sidebar nav={nav[audience]} pathname={pathname} audience={audience} />
              </div>
            )}
          </div>
        </aside>

        <main id="content" tabIndex={-1} className="min-w-0 flex-1 outline-none">
          {children}
        </main>
      </div>

      <footer className={cn("border-t border-border", footerSky)}>
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center gap-x-6 gap-y-2 px-5 py-6 text-sm text-muted-foreground">
          <span>© Selestial</span>
          <Link href="/using-selestial" className={cn("hover:text-strong", focusRing)}>
            Using Selestial
          </Link>
          <Link href="/developers" className={cn("hover:text-strong", focusRing)}>
            Developers
          </Link>
          <Link href="/walkthroughs" className={cn("hover:text-strong", focusRing)}>
            Walkthroughs
          </Link>
          <Link href="/changelog" className={cn("hover:text-strong", focusRing)}>
            Changelog
          </Link>
          <a href="/llms.txt" className={cn("hover:text-strong", focusRing)}>
            llms.txt
          </a>
          <a href="/privacy" className={cn("hover:text-strong", focusRing)}>
            Privacy
          </a>
          <a href="/app/help" className={cn("ml-auto hover:text-strong", focusRing)}>
            Help & Support
          </a>
        </div>
        <FooterTown />
      </footer>

      {drawerOpen ? <Drawer nav={nav[audience]} pathname={pathname} audience={audience} onClose={() => setDrawerOpen(false)} /> : null}
      {searchOpen ? <SearchDialog index={index} audience={audience} onClose={() => setSearchOpen(false)} /> : null}
    </div>
  );
}

function HeaderLink({ href, active, children }: { href: string; active: boolean; children: React.ReactNode }) {
  return (
    <Link href={href} aria-current={active ? "page" : undefined} className={cn("inline-flex h-9 items-center rounded-lg px-2.5 text-sm font-medium", active ? "text-strong" : "text-muted-foreground hover:text-strong", focusRing)}>
      {children}
    </Link>
  );
}

function AudienceSwitch({ audience, className }: { audience: DocAudience; className?: string }) {
  return (
    <nav aria-label="Documentation for" data-tray="lead" className={cn(trayGroup, "flex-nowrap items-center", className)}>
      {(["product", "developers"] as const).map((key) => (
        <Link
          key={key}
          href={AUDIENCE_INFO[key].path}
          aria-current={audience === key ? "true" : undefined}
          className={cn("inline-flex h-7 flex-1 items-center justify-center rounded-full px-3 text-sm font-medium whitespace-nowrap transition-colors", audience === key ? trayOn : "text-muted-foreground hover:text-strong", focusRing)}
        >
          {AUDIENCE_INFO[key].label}
        </Link>
      ))}
    </nav>
  );
}

function Sidebar({ nav, pathname, audience }: { nav: NavCollection[]; pathname: string; audience: DocAudience }) {
  return (
    <nav aria-label={`${AUDIENCE_INFO[audience].label} guides`} className="grid gap-4 pt-2">
      <Link href={AUDIENCE_INFO[audience].path} aria-current={pathname === AUDIENCE_INFO[audience].path ? "page" : undefined} className={cn("rounded-lg px-2 py-1.5 text-sm font-medium", pathname === AUDIENCE_INFO[audience].path ? "glass-lens text-brand-300" : "text-strong hover:bg-muted", focusRing)}>
        {audience === "developers" ? "Selestial API" : "Overview"}
      </Link>
      {nav.map((collection) => (
        <SidebarGroup key={collection.id} collection={collection} pathname={pathname} />
      ))}
      {audience === "product" ? (
        <div className="grid gap-0.5 border-t border-border pt-3">
          <SideLink href="/walkthroughs" active={pathname.startsWith("/walkthroughs")}>
            Walkthroughs
          </SideLink>
          <SideLink href="/changelog" active={pathname.startsWith("/changelog")}>
            Changelog
          </SideLink>
        </div>
      ) : (
        <div className="grid gap-0.5 border-t border-border pt-3">
          <SideLink href="/changelog" active={pathname.startsWith("/changelog")}>
            Changelog
          </SideLink>
        </div>
      )}
    </nav>
  );
}

function SidebarGroup({ collection, pathname }: { collection: NavCollection; pathname: string }) {
  const contains = collection.pages.some((page) => page.path === pathname);
  const [open, setOpen] = useState(true);
  const id = useId();
  return (
    <div>
      <button type="button" onClick={() => setOpen((value) => !value)} aria-expanded={open} aria-controls={id} className={cn("flex w-full items-center justify-between rounded-md px-2 py-1 text-left text-xs font-semibold tracking-wide uppercase", contains ? "text-strong" : "text-muted-foreground hover:text-strong", focusRing)}>
        {collection.title}
        <ChevronDown className={cn("size-3.5 transition-transform motion-reduce:transition-none", open ? "" : "-rotate-90")} aria-hidden />
      </button>
      {open ? (
        <ul id={id} className="mt-1 grid gap-0.5">
          {collection.pages.map((page) => (
            <li key={page.id}>
              <SideLink href={page.path} active={page.path === pathname}>
                {page.title}
              </SideLink>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function SideLink({ href, active, children }: { href: string; active: boolean; children: React.ReactNode }) {
  return (
    <Link href={href} aria-current={active ? "page" : undefined} className={cn("block rounded-lg px-2 py-1.5 text-sm leading-snug", active ? "glass-lens font-semibold text-brand-300" : "text-muted-foreground hover:bg-muted hover:text-strong", focusRing)}>
      {children}
    </Link>
  );
}

/** Keeps Tab inside a dialog and gives focus back where it was when it closes. */
function useDialog(onClose: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      } else if (event.key === "Tab" && ref.current) {
        const items = [...ref.current.querySelectorAll<HTMLElement>("a[href], button, input, [tabindex]:not([tabindex='-1'])")];
        if (!items.length) return;
        const first = items[0];
        const last = items[items.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
      before?.focus?.();
    };
  }, [onClose]);
  return ref;
}

function Drawer({ nav, pathname, audience, onClose }: { nav: NavCollection[]; pathname: string; audience: DocAudience; onClose: () => void }) {
  const ref = useDialog(onClose);
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>("button")?.focus();
  }, [ref]);
  return (
    <div className="fixed inset-0 z-50 lg:hidden">
      <div className="absolute inset-0 bg-[#211a35]/40" onClick={onClose} aria-hidden />
      <div ref={ref} role="dialog" aria-modal="true" aria-label="Navigation" className="absolute inset-y-0 left-0 flex w-[min(20rem,88vw)] flex-col bg-card shadow-xl">
        <div className="flex h-14 items-center justify-between border-b border-border px-3">
          <span className="text-sm font-semibold text-strong">{AUDIENCE_INFO[audience].label}</span>
          <button type="button" onClick={onClose} className={cn("inline-flex size-9 items-center justify-center rounded-lg hover:bg-muted", focusRing)} aria-label="Close navigation">
            <X className="size-5" aria-hidden />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-8">
          <Sidebar nav={nav} pathname={pathname} audience={audience} />
        </div>
      </div>
    </div>
  );
}

function SearchDialog({ index, audience, onClose }: { index: SearchEntry[]; audience: DocAudience; onClose: () => void }) {
  const router = useRouter();
  const ref = useDialog(onClose);
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState<DocAudience | "all">(audience);
  const [active, setActive] = useState(0);
  const sent = useRef(new Set<string>());

  useEffect(() => input.current?.focus(), []);

  const results = useMemo(() => {
    if (!query.trim()) {
      const ids = SUGGESTED[audience];
      return ids.map((id) => index.find((entry) => entry.id === id)).filter((entry): entry is SearchEntry => Boolean(entry));
    }
    return searchPages(index, query, scope === "all" ? undefined : scope, 10);
  }, [index, query, scope, audience]);

  // One count for a search that found nothing, after the reader stops typing. The server scrubs the words.
  useEffect(() => {
    const words = query.trim().toLowerCase();
    if (words.length < 3 || results.length || sent.current.has(words)) return;
    const timer = setTimeout(() => {
      sent.current.add(words);
      void recordDocSignal("search_no_results", words);
    }, 1500);
    return () => clearTimeout(timer);
  }, [query, results.length]);

  const go = useCallback(
    (entry: SearchEntry) => {
      onClose();
      router.push(entry.path);
    },
    [onClose, router],
  );

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActive((value) => Math.min(value + 1, results.length - 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((value) => Math.max(value - 1, 0));
    } else if (event.key === "Enter" && results[active]) {
      event.preventDefault();
      go(results[active]);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center p-3 pt-[10vh] sm:p-6 sm:pt-[12vh]">
      <div className="absolute inset-0 bg-[#211a35]/40" onClick={onClose} aria-hidden />
      <div ref={ref} role="dialog" aria-modal="true" aria-label="Search the documentation" className="relative flex max-h-[75vh] w-full max-w-xl flex-col overflow-hidden glass-card rounded-2xl shadow-2xl">
        <div className="flex items-center gap-2 border-b border-border px-3">
          <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          <input aria-label={audience === "developers" ? "Search developer docs" : "Search guides, agents, settings"}
            ref={input}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActive(0);
            }}
            onKeyDown={onKeyDown}
            placeholder={audience === "developers" ? "Search developer docs" : "Search guides, agents, settings"}
            className="h-12 min-w-0 flex-1 bg-transparent text-[15px] text-strong outline-none placeholder:text-muted-foreground"
            role="combobox"
            aria-expanded="true"
            aria-controls={listId}
            aria-activedescendant={results[active] ? `${listId}-${active}` : undefined}
            aria-autocomplete="list"
            autoComplete="off"
            spellCheck={false}
            maxLength={120}
          />
          <button type="button" onClick={onClose} className={cn("rounded-md border border-border px-1.5 py-0.5 text-[11px] text-muted-foreground", focusRing)}>
            Esc
          </button>
        </div>
        <div className="flex items-center gap-1 border-b border-border px-3 py-2 text-xs" role="group" aria-label="Search in">
          {(["product", "developers", "all"] as const).map((key) => (
            <button key={key} type="button" onClick={() => setScope(key)} aria-pressed={scope === key} className={cn("rounded-md px-2 py-1 font-medium", scope === key ? "bg-brand-950 text-brand-300" : "text-muted-foreground hover:text-strong", focusRing)}>
              {key === "all" ? "Everything" : AUDIENCE_INFO[key].label}
            </button>
          ))}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-2">
          {!query.trim() ? <p className="px-2 pt-1 pb-2 text-xs font-medium text-muted-foreground">Suggested</p> : null}
          {results.length ? (
            <ul id={listId} role="listbox" aria-label="Results" className="grid gap-0.5">
              {results.map((entry, i) => (
                <li key={entry.id} id={`${listId}-${i}`} role="option" aria-selected={i === active}>
                  <Link
                    href={entry.path}
                    onClick={onClose}
                    onMouseEnter={() => setActive(i)}
                    tabIndex={-1}
                    className={cn("block rounded-lg px-3 py-2", i === active ? "bg-brand-950" : "hover:bg-muted")}
                  >
                    <span className="block text-[11px] font-medium text-muted-foreground">
                      {AUDIENCE_INFO[entry.audience].label} · {entry.collection}
                    </span>
                    <span className={cn("block text-sm font-medium", i === active ? "text-brand-300" : "text-strong")}>{entry.title}</span>
                    <span className="line-clamp-1 block text-xs text-muted-foreground">{entry.summary}</span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <div className="px-3 py-6 text-center" aria-live="polite">
              <p className="text-sm font-medium text-strong">No guides match “{query.trim()}”.</p>
              <p className="mt-1 text-sm text-muted-foreground">
                Try other words, search {scope === "all" ? "one audience" : "Everything"}, or{" "}
                <a href="/app/help?tab=answers" className="font-medium text-brand-300 underline underline-offset-4">
                  ask in Selestial
                </a>{" "}
                if you’re signed in.
              </p>
            </div>
          )}
        </div>
        <p className="border-t border-border px-3 py-2 text-[11px] text-muted-foreground">Searches published guides only. What you type stays in your browser unless nothing matches; then only the words are counted, without numbers or addresses.</p>
      </div>
    </div>
  );
}
