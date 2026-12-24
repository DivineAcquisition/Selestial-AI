"use client";

/**
 * The jump menu (⌘K) the staff console and HQ share: one box, a list that follows the keyboard, and whatever each
 * console looks up as the person types. It draws results and opens one; what they are is the caller's.
 */
import { useRouter } from "next/navigation";
import { useEffect, useId, useState } from "react";

import { ArrowRight, CheckCircle2, Search } from "@/components/icons";
import { Dialog, DialogPopup, DialogTitle } from "@/components/ui/dialog";
import type { StaffIcon } from "@/components/staff/nav";
import { cn } from "@/lib/utils";

export type JumpResult = { key: string; group: string; label: string; hint?: string; href: string; icon: StaffIcon; trailing?: React.ReactNode };

/** Every word typed is somewhere in the texts. */
export function matches(query: string, ...texts: (string | null | undefined)[]) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const haystack = texts.filter(Boolean).join(" ").toLowerCase();
  return words.every((word) => haystack.includes(word));
}

/** Opens and closes the menu with ⌘K or Ctrl+K anywhere in the console. */
export function useJumpKey(toggle: () => void) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        toggle();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggle]);
}

export function JumpDialog({ open, onClose, children }: { open: boolean; onClose: () => void; children: React.ReactNode }) {
  return (
    <Dialog open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
      <DialogPopup className="max-w-xl gap-0 overflow-hidden bg-card p-0 sm:mt-[12vh] sm:self-start" showCloseButton={false} bottomStickOnMobile={false}>
        <DialogTitle className="sr-only">Jump to</DialogTitle>
        {open ? children : null}
      </DialogPopup>
    </Dialog>
  );
}

export function JumpList({ query, onQuery, results, searching, label, placeholder, onClose }: { query: string; onQuery: (next: string) => void; results: JumpResult[]; searching: boolean; label: string; placeholder: string; onClose: () => void }) {
  const router = useRouter();
  const [cursor, setCursor] = useState(0);
  const listId = useId();
  const at = Math.min(cursor, Math.max(0, results.length - 1));
  const go = (result: JumpResult | undefined) => {
    if (!result) return;
    onClose();
    router.push(result.href);
  };

  let lastGroup = "";
  return (
    <div className="flex max-h-[min(32rem,80dvh)] flex-col">
      <div className="flex items-center gap-2.5 border-b border-border px-4">
        <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <input
          autoFocus
          value={query}
          onChange={(event) => {
            onQuery(event.target.value);
            setCursor(0);
          }}
          onKeyDown={(event) => {
            const count = Math.max(1, results.length);
            if (event.key === "ArrowDown") setCursor((at + 1) % count);
            else if (event.key === "ArrowUp") setCursor((at - 1 + count) % count);
            else if (event.key === "Enter") go(results[at]);
            else return;
            event.preventDefault();
          }}
          role="combobox"
          aria-expanded="true"
          aria-controls={listId}
          aria-activedescendant={results[at] ? `${listId}-${at}` : undefined}
          aria-label={label}
          placeholder={placeholder}
          className="h-13 min-w-0 flex-1 bg-transparent text-[0.9375rem] text-strong outline-none placeholder:text-muted-foreground"
        />
        <kbd className="rounded border border-border bg-muted px-1.5 text-[11px] text-muted-foreground">Esc</kbd>
      </div>
      <ul id={listId} role="listbox" aria-label="Results" className="min-h-0 flex-1 overflow-y-auto p-2">
        {results.length === 0 ? (
          <li className="px-3 py-8 text-center text-sm text-muted-foreground">{searching ? "Searching…" : "Nothing matches."}</li>
        ) : (
          results.map((result, index) => {
            const heading = result.group !== lastGroup ? result.group : null;
            lastGroup = result.group;
            const Icon = result.icon;
            return (
              <li key={result.key} role="presentation">
                {heading ? <p className="px-2.5 pt-2 pb-1 text-[10.5px] font-semibold tracking-[0.14em] text-muted-foreground uppercase">{heading}</p> : null}
                <div
                  id={`${listId}-${index}`}
                  role="option"
                  aria-selected={index === at}
                  onMouseMove={() => setCursor(index)}
                  onClick={() => go(result)}
                  className={cn("flex cursor-pointer items-center gap-3 rounded-lg px-2.5 py-2", index === at ? "bg-brand-500/10" : "")}
                >
                  <span className={cn("flex size-8 shrink-0 items-center justify-center rounded-lg", index === at ? "bg-brand-500 text-white" : "bg-muted text-muted-foreground")}>
                    <Icon className="size-4" aria-hidden />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-strong">{result.label}</span>
                    {result.hint ? <span className="block truncate text-xs text-muted-foreground">{result.hint}</span> : null}
                  </span>
                  {result.trailing}
                  {index === at ? <ArrowRight className="size-4 shrink-0 text-brand-300" aria-hidden /> : null}
                </div>
              </li>
            );
          })
        )}
      </ul>
      <div className="flex items-center gap-4 border-t border-border px-4 py-2 text-[11px] text-muted-foreground">
        <span>
          <kbd className="font-sans">↑↓</kbd> move
        </span>
        <span>
          <kbd className="font-sans">↵</kbd> open
        </span>
        <span className="ml-auto flex items-center gap-1">
          <CheckCircle2 className="size-3" aria-hidden />
          Staff only. Every action is checked again on the server.
        </span>
      </div>
    </div>
  );
}
