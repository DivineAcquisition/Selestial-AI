"use client";

/**
 * The changelog's notes with a filter for who they are for. Every note is in the page as it is served, so it reads,
 * prints and is searched without JavaScript; the filter only hides. A link to one note always shows it: when the
 * filter would hide it, the filter goes back to everyone.
 */
import Link from "next/link";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import { LinkIcon } from "@/components/icons";
import { cn } from "@/lib/utils";

import { AUDIENCE_INFO, DOC_AUDIENCES, type DocAudience } from "../../../convex/lib/docs/model";

export type ChangelogItem = {
  id: string;
  /** A fingerprint of the public words, which HQ reads back to know the approved words are live. */
  revision: string;
  date: string;
  day: string;
  audience: DocAudience;
  category: { id: string; label: string } | null;
  area: string | null;
  title: string;
  body: string;
  who: string | null;
  /** Its week on the updates page, when that has the steps. */
  how: string | null;
  links: { label: string; to: string }[];
};

type Filter = "all" | DocAudience;
const FILTERS: readonly { id: Filter; label: string }[] = [{ id: "all", label: "Everything" }, ...DOC_AUDIENCES.map((id) => ({ id, label: AUDIENCE_INFO[id].label }))];

const focusRing = "outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 focus-visible:ring-offset-background";
const pill = "rounded-full px-2 py-0.5 font-medium";

function onAddress(listener: () => void) {
  window.addEventListener("hashchange", listener);
  window.addEventListener("popstate", listener);
  return () => {
    window.removeEventListener("hashchange", listener);
    window.removeEventListener("popstate", listener);
  };
}

/** The filter named in the address (?audience=developers), or everyone. */
export function filterFrom(search: string): Filter {
  const named = new URLSearchParams(search).get("audience");
  return (DOC_AUDIENCES as readonly string[]).includes(named ?? "") ? (named as DocAudience) : "all";
}

/** The filter to show: a note linked to directly is never hidden by it. */
export function filterFor(chosen: Filter, hash: string, items: readonly Pick<ChangelogItem, "id" | "audience">[]): Filter {
  const linked = items.find((item) => item.id === hash);
  return linked && chosen !== "all" && linked.audience !== chosen ? "all" : chosen;
}

export function ChangelogList({ items }: { items: ChangelogItem[] }) {
  // The address as the server knows it (nothing), then as the browser does, without a mismatch between the two.
  const search = useSyncExternalStore(onAddress, () => window.location.search, () => "");
  const hash = useSyncExternalStore(onAddress, () => decodeURIComponent(window.location.hash.slice(1)), () => "");
  const [picked, setPicked] = useState<{ filter: Filter; hash: string } | null>(null);
  // A choice made here stands until a link to another note is followed.
  const filter = picked && picked.hash === hash ? picked.filter : filterFor(picked?.filter ?? filterFrom(search), hash, items);
  const shown = items.filter((item) => filter === "all" || item.audience === filter).length;

  // The browser scrolled before the filter opened up (or before the page was ready): bring the linked note into view once.
  const reached = useRef("");
  useEffect(() => {
    if (!hash || reached.current === hash) return;
    const target = document.getElementById(hash);
    if (!target) return;
    reached.current = hash;
    target.scrollIntoView({ block: "start" });
  }, [hash, filter]);

  const choose = (next: Filter) => {
    setPicked({ filter: next, hash });
    const url = new URL(window.location.href);
    if (next === "all") url.searchParams.delete("audience");
    else url.searchParams.set("audience", next);
    window.history.replaceState(window.history.state, "", url);
  };

  return (
    <>
      <div role="group" aria-label="Show updates for" className="mt-6 flex flex-wrap gap-1.5 text-sm">
        {FILTERS.map((option) => (
          <button
            key={option.id}
            type="button"
            aria-pressed={filter === option.id}
            onClick={() => choose(option.id)}
            className={cn("inline-flex min-h-9 items-center rounded-lg px-3 font-medium", filter === option.id ? "bg-brand-950 text-brand-300" : "text-muted-foreground hover:bg-muted hover:text-strong", focusRing)}
          >
            {option.label}
          </button>
        ))}
      </div>
      <p role="status" className="sr-only">
        {shown === 1 ? "1 update shown" : `${shown} updates shown`}
      </p>
      {shown === 0 ? <p className="mt-10 text-[0.975rem] text-muted-foreground">Nothing has shipped here yet. Choose Everything to see every update.</p> : null}
      <ol className="mt-8 grid gap-8 border-l border-border pl-6">
        {items.map((item) => (
          <li key={item.id} id={item.id} data-revision={item.revision} hidden={filter !== "all" && item.audience !== filter} className="group relative min-w-0 scroll-mt-24">
            <span className="absolute top-1.5 -left-[1.82rem] size-2.5 rounded-full border-2 border-card bg-brand-500" aria-hidden />
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <time dateTime={item.date} className="font-medium text-muted-foreground">
                {item.day}
              </time>
              {item.category ? <span className={cn(pill, item.category.id === "action_required" ? "bg-amber-500/10 text-warning-foreground ring-1 ring-amber-500/30" : "bg-brand-950 text-brand-300")}>{item.category.label}</span> : null}
              {item.audience === "developers" ? <span className={cn(pill, "bg-[#211a35] text-white")}>{AUDIENCE_INFO.developers.label}</span> : <span className={cn(pill, item.category ? "bg-muted text-muted-foreground" : "bg-brand-950 text-brand-300")}>{item.area ?? AUDIENCE_INFO.product.label}</span>}
            </div>
            <h2 className="mt-1.5 font-display text-lg font-semibold [overflow-wrap:anywhere] text-strong">
              {item.title}{" "}
              <a href={`#${item.id}`} aria-label={`Link to “${item.title}”`} className={cn("inline-flex rounded-md align-[-2px] text-muted-foreground opacity-0 group-hover:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-70", focusRing)}>
                <LinkIcon className="size-4" aria-hidden />
              </a>
            </h2>
            <p className="mt-1 text-[0.975rem] leading-relaxed [overflow-wrap:anywhere] text-muted-foreground">{item.body}</p>
            {item.who ? (
              <p className="mt-1.5 text-sm text-muted-foreground">
                <span className="font-medium text-strong">Who it’s for:</span> {item.who}
              </p>
            ) : null}
            {item.links.length || item.how ? (
              <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm">
                {item.how ? (
                  <li>
                    <Link href={item.how} aria-label={`How to use it: ${item.title}`} className={cn("rounded-sm font-medium text-brand-300 underline underline-offset-4", focusRing)}>
                      How to use it
                    </Link>
                  </li>
                ) : null}
                {item.links.map((link) => (
                  <li key={link.to}>
                    <Link href={link.to} className={cn("rounded-sm font-medium text-brand-300 underline underline-offset-4", focusRing)}>
                      {link.label}
                    </Link>
                  </li>
                ))}
              </ul>
            ) : null}
          </li>
        ))}
      </ol>
    </>
  );
}
