"use client";

/**
 * The command palette: one box for getting around, opened from the header or with Cmd/Ctrl+K.
 * It opens pages and records and leaves words in the assistant's composer for the person to read and send. Choosing
 * something here never sends, publishes, charges, assigns or approves anything.
 *
 * It offers only what this person can open (src/lib/app/palette.ts) and searches clients through the same bounded,
 * company-scoped query their picker uses (convex/clients.ts `find`). It holds no list of its own: switching company
 * remounts the workspace, and closing it forgets what was typed.
 */
import { useQuery } from "convex/react";
import { useRouter } from "next/navigation";
import { Component, createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";

import { AgentAvatar } from "@/components/app/agent";
import { useEntitlements } from "@/components/app/billing/entitlements";
import { useChat } from "@/components/app/chat/chat-context";
import { mayDo, useCompany } from "@/components/app/company";
import { ITEM_ICON } from "@/components/app/sidebar-parts";
import { useNow } from "@/components/app/use-now";
import { ArrowRight, CalendarIcon, GearIcon, HouseIcon, MessageSquareText, Search, Sparkles, type LucideIcon } from "@/components/icons";
import { Dialog, DialogPopup, DialogTitle } from "@/components/ui/dialog";
import { RELATIONSHIP_LABELS } from "@/lib/app/clients";
import { localDate } from "@/lib/app/format";
import type { NavItemId } from "@/lib/app/navigation";
import { agentsFor, asksWhoIsFree, dayAfter, destinationsFor, findDestinations, findSettings, FREE_WINDOW, freeCleanersHref, isPaletteKey, matchesWords } from "@/lib/app/palette";
import { recordHref } from "@/lib/app/record-link";
import { cn } from "@/lib/utils";

import { api } from "../../../convex/_generated/api";
import type { Agent } from "../../../convex/lib/statuses";

type Palette = { open: boolean; show: () => void };
const PaletteContext = createContext<Palette | null>(null);

/** Null outside the workspace, where there is nothing to open. */
export const useCommandPalette = () => useContext(PaletteContext);

/** Another dialog, sheet or menu is on top: the shortcut belongs to it until it closes. */
const ON_TOP = "[role=dialog][data-open], [role=alertdialog][data-open], [role=menu][data-open], [role=listbox][data-open]";
const isMac = () => /mac|iphone|ipad/i.test(navigator.platform || navigator.userAgent);

export function CommandPaletteProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  // What had the keyboard when it opened. Kept here because the search field takes the focus before the dialog looks.
  const from = useRef<HTMLElement | null>(null);
  const show = useCallback(() => {
    from.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setOpen(true);
  }, []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const at = event.target instanceof HTMLElement ? event.target : null;
      if (!isPaletteKey(event, isMac(), Boolean(at?.isContentEditable))) return;
      if (document.querySelector("[data-command-palette]")) {
        event.preventDefault();
        setOpen(false);
        return;
      }
      if (document.querySelector(ON_TOP)) return;
      event.preventDefault();
      show();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [show]);
  const value = useMemo(() => ({ open, show }), [open, show]);
  // Where the keyboard goes when it closes: back to what had it, unless something was chosen that takes it instead.
  const chosen = useRef(false);
  return (
    <PaletteContext.Provider value={value}>
      {children}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogPopup
          data-command-palette
          showCloseButton={false}
          finalFocus={() => {
            const leave = chosen.current;
            chosen.current = false;
            return leave ? false : (from.current ?? true);
          }}
          className="max-w-xl gap-0 overflow-hidden p-0 max-sm:h-full sm:mt-[8vh] sm:self-start"
        >
          <DialogTitle className="sr-only">Search and go to</DialogTitle>
          {/* Mounted with the dialog, so it starts empty each time and stays whole while the dialog leaves. */}
          <Body
            onChoose={() => {
              chosen.current = true;
              setOpen(false);
            }}
            onClose={() => setOpen(false)}
          />
        </DialogPopup>
      </Dialog>
    </PaletteContext.Provider>
  );
}

/** The header's way in, for a finger or a pointer. */
export function PaletteButton({ className }: { className?: string }) {
  const palette = useCommandPalette();
  if (!palette) return null;
  return (
    <button type="button" onClick={palette.show} aria-haspopup="dialog" aria-expanded={palette.open} aria-keyshortcuts="Meta+K Control+K" aria-label="Search and go to" title="Search and go to" data-palette-button className={className}>
      <Search className="size-4" aria-hidden />
      <span className="max-sm:hidden">Search</span>
    </button>
  );
}

type Row = { key: string; group: string; label: string; hint?: string; icon: ReactNode; run: () => void };

const mark = "flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground";
const Icon = ({ as: As }: { as: LucideIcon }) => (
  <span className={mark}>
    <As className="size-4" aria-hidden />
  </span>
);

type Client = { customerId: string; name: string; relationship: string; archived: boolean };
type Found = { for: string; clients: Client[] | "failed" };

/** The client search, apart from the box so a refusal takes only its group away. */
function ClientSearch({ q, onFound }: { q: string; onFound: (found: Found) => void }) {
  const { companyId } = useCompany();
  const clients = useQuery(api.clients.find, { companyId, q });
  useEffect(() => {
    if (clients) onFound({ for: q, clients });
  }, [clients, q, onFound]);
  return null;
}
class SearchGuard extends Component<{ children: ReactNode; onFail: () => void }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    this.props.onFail();
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

/** Typing settles before it is searched, so each letter isn't a query of its own. */
function useSettled(value: string, wait = 180): string {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(value), wait);
    return () => window.clearTimeout(timer);
  }, [value, wait]);
  return settled;
}

function Body({ onChoose, onClose }: { onChoose: () => void; onClose: () => void }) {
  const router = useRouter();
  const company = useCompany();
  const now = useNow();
  const chat = useChat();
  const entitlements = useEntitlements();
  const list = useId();
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(0);
  const [found, setFound] = useState<Found | null>(null);
  const box = useRef<HTMLUListElement>(null);
  const typed = query.trim();
  const settled = useSettled(typed);
  // A plan for Recruiter alone has no clients to look through.
  const searches = entitlements !== undefined && !entitlements.recruiterOnly;
  const looking = searches && typed.length >= 2;
  const clients = looking && found?.for === typed ? found.clients : undefined;

  const recurring = useQuery(api.recurring.access, { companyId: company.companyId });
  const viewer = useMemo(() => ({ role: company.role, limited: company.limited, areas: company.areas, workflowPowers: company.workflowPowers, access: entitlements?.agents, recurring: recurring?.on === true }), [recurring, company.role, company.limited, company.areas, company.workflowPowers, entitlements]);
  const destinations = useMemo(() => destinationsFor(viewer, mayDo(company, "view")), [viewer, company]);

  const go = (href: string) => {
    onChoose();
    router.push(href);
  };
  const rows: Row[] = [];
  const free = asksWhoIsFree(typed);
  if (free && now && destinations.some((row) => row.key === "cleaners")) {
    const today = localDate(now, company.timezone);
    rows.push({ key: "free", group: "Actions", label: `Cleaners free ${free}, ${FREE_WINDOW.words}`, hint: "Opens Cleaners with that filter. Change the time there.", icon: <Icon as={CalendarIcon} />, run: () => go(freeCleanersHref(free === "today" ? today : dayAfter(today))) });
  }
  if (clients && clients !== "failed")
    for (const client of clients.slice(0, 6)) rows.push({ key: `client:${client.customerId}`, group: "Clients", label: client.name, hint: client.archived ? "Archived" : (RELATIONSHIP_LABELS[client.relationship as keyof typeof RELATIONSHIP_LABELS] ?? ""), icon: <Icon as={ITEM_ICON.customers} />, run: () => go(recordHref("client", client.customerId)) });
  for (const row of [...findDestinations(destinations, typed), ...findSettings(viewer, typed)])
    rows.push({ key: row.key, group: "Go to", label: row.label, hint: row.hint, icon: row.agent ? <AgentAvatar agent={row.agent} size="md" className="size-8" /> : <Icon as={row.key.startsWith("settings") ? GearIcon : (ITEM_ICON[row.key as NavItemId] ?? HouseIcon)} />, run: () => go(row.href) });
  // A support session has no chat of its own; the assistant belongs to the company's people.
  if (!company.limited && !chat.support) {
    for (const agent of agentsFor(viewer).filter((each) => each.workflow === "built" && typed.length >= 2 && matchesWords(typed, `chat talk message ask ${each.label}`)).slice(0, 3))
      rows.push({
        key: `chat:${agent.id}`,
        group: "Actions",
        label: `Chat with ${agent.label}`,
        icon: <Icon as={MessageSquareText} />,
        run: () => {
          onChoose();
          chat.openChat({ to: agent.id as Agent });
        },
      });
    if (typed.length >= 3)
      rows.push({
        key: "ask",
        group: "Actions",
        label: `Ask Selestial AI: “${typed.length > 60 ? `${typed.slice(0, 57)}…` : typed}”`,
        hint: "Opens Chat with your words in the message box. You send them.",
        icon: <Icon as={Sparkles} />,
        run: () => {
          onChoose();
          chat.ask(typed);
        },
      });
  }
  const groups = [...new Set(rows.map((row) => row.group))];
  const ordered = groups.flatMap((group) => rows.filter((row) => row.group === group));
  const at = Math.min(cursor, Math.max(0, ordered.length - 1));

  const move = (next: number) => {
    setCursor(next);
    box.current?.querySelector(`[data-index="${next}"]`)?.scrollIntoView({ block: "nearest" });
  };
  const status = looking && clients === undefined ? "Searching clients" : clients === "failed" ? "Clients can’t be searched right now." : ordered.length === 0 ? "Nothing matches." : `${ordered.length} ${ordered.length === 1 ? "result" : "results"}`;

  return (
    <div className="flex min-h-0 flex-col max-sm:h-full sm:max-h-[min(34rem,76dvh)]">
      <div className="flex items-center gap-2.5 border-b border-line px-4">
        <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <input
          autoFocus
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setCursor(0);
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            const count = Math.max(1, ordered.length);
            if (event.key === "ArrowDown") move((at + 1) % count);
            else if (event.key === "ArrowUp") move((at - 1 + count) % count);
            else if (event.key === "Enter") ordered[at]?.run();
            else return;
            event.preventDefault();
          }}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={ordered.length > 0}
          aria-controls={list}
          aria-activedescendant={ordered[at] ? `${list}-${at}` : undefined}
          aria-label="Search pages, clients and actions"
          placeholder={searches ? "Search pages, clients and actions" : "Search pages and actions"}
          autoComplete="off"
          spellCheck={false}
          className="h-14 min-w-0 flex-1 bg-transparent text-base text-strong outline-none placeholder:text-placeholder"
        />
        <button type="button" onClick={onClose} className="inline-flex min-h-8 items-center rounded-lg border border-line px-2 text-xs font-medium text-muted-foreground hover:text-strong focus-visible:outline-2 focus-visible:outline-brand-500 pointer-coarse:min-h-11 pointer-coarse:px-3">
          Close
        </button>
      </div>
      {looking && settled.length >= 2 ? (
        <SearchGuard key={settled} onFail={() => setFound({ for: settled, clients: "failed" })}>
          <ClientSearch q={settled} onFound={setFound} />
        </SearchGuard>
      ) : null}
      <ul ref={box} id={list} role="listbox" aria-label="Results" className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-2 pb-[calc(0.5rem+env(safe-area-inset-bottom))]">
        {ordered.map((row, index) => (
          <li key={row.key} role="presentation">
            {index === 0 || ordered[index - 1]!.group !== row.group ? (
              <p role="presentation" className="px-2.5 pt-2.5 pb-1 text-xs font-semibold text-muted-foreground">
                {row.group}
              </p>
            ) : null}
            {/* The box keeps the keyboard, so a row is an option rather than a button of its own. */}
            <div
              id={`${list}-${index}`}
              role="option"
              aria-selected={index === at}
              data-index={index}
              data-palette-row={row.key}
              onPointerMove={() => index !== at && setCursor(index)}
              onPointerDown={(event) => event.preventDefault()}
              onClick={row.run}
              className={cn("flex min-h-11 cursor-pointer items-center gap-3 rounded-xl px-2.5 py-1.5", index === at ? "bg-state-selected text-state-selected-ink" : "text-strong")}
            >
              {row.icon}
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium wrap-anywhere">{row.label}</span>
                {row.hint ? <span className="block truncate text-xs text-muted-foreground">{row.hint}</span> : null}
              </span>
              {index === at ? <ArrowRight className="size-4 shrink-0" aria-hidden /> : null}
            </div>
          </li>
        ))}
        {ordered.length === 0 ? <li role="presentation" className="px-3 py-8 text-center text-sm text-muted-foreground">{status}</li> : null}
      </ul>
      <p role="status" className={cn("border-t border-line px-4 py-2 text-xs text-muted-foreground", ordered.length === 0 && "sr-only")}>
        {status}
        <span aria-hidden className="pointer-coarse:hidden"> · ↑ ↓ to move, Enter to open, Esc to close</span>
      </p>
    </div>
  );
}
