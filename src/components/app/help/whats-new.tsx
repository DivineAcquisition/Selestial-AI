"use client";

/**
 * What's new, inside Help & Support: the latest changes to Selestial and how to use them, from the public changelog (convex/releaseFeed.ts).
 * Opening it marks what it shows as seen, for this person in this company. It interrupts nothing, and when it can't be
 * read the rest of Selestial never notices: the query's error is an answer here, not a crash.
 */
import { useMutation, useQueries } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useEffect, useMemo, useRef, useState } from "react";

import { ArrowUpRight } from "@/components/icons";
import { Skeleton } from "@/components/ui/skeleton";
import { useQuietly } from "@/lib/app/report-failure";
import { formatShipped } from "@/lib/app/shipped-day";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { updateHref } from "../../../../convex/lib/docs/weeks";

export type NewsFeed = FunctionReturnType<typeof api.releaseFeed.feed>;

/** Where a note is read in full: its week on the updates page. A plain address: whichever host this is on sends it to the right one (src/lib/hosts.ts). */
export const newsHref = (item?: { id: string; date: string }) => (item ? updateHref(item) : "/updates");

function useNews(companyId: Id<"companies">): NewsFeed | "loading" | "failed" {
  const queries = useMemo(() => ({ feed: { query: api.releaseFeed.feed, args: { companyId } } }), [companyId]);
  const { feed } = useQueries(queries) as { feed: NewsFeed | Error | undefined };
  return feed === undefined ? "loading" : feed instanceof Error ? "failed" : feed;
}

/**
 * Whether something is new to this person, for the one quiet mark on Help & Support. Someone here for the first time
 * has the archive noted as seen, in the background: nothing waits for it, and if it fails it is tried on another visit.
 */
export function useNewsMark(companyId: Id<"companies">): boolean {
  const news = useNews(companyId);
  const begin = useMutation(api.releaseFeed.begin);
  const quietly = useQuietly();
  const asked = useRef<string | null>(null);
  const first = typeof news === "object" && news.reading === "not_started";
  useEffect(() => {
    if (!first || asked.current === companyId) return;
    asked.current = companyId;
    quietly(begin({ companyId }), "help.news.begin");
  }, [first, begin, companyId, quietly]);
  return typeof news === "object" && news.unread > 0;
}

export function WhatsNew({ companyId }: { companyId: Id<"companies"> }) {
  // One company's list never carries over to the next one switched to.
  return <Notes key={companyId} companyId={companyId} />;
}

function Notes({ companyId }: { companyId: Id<"companies"> }) {
  const news = useNews(companyId);
  const seen = useMutation(api.releaseFeed.seen);
  const quietly = useQuietly();
  // The list as it was when opened. Marking it seen changes what the query answers, and the page shouldn't move while it is read.
  const [opened, setOpened] = useState<NewsFeed | null>(null);
  if (opened === null && typeof news === "object") setOpened(news);
  useEffect(() => {
    if (!opened || opened.reading === "off" || !opened.items.length) return;
    quietly(seen({ companyId, ids: opened.items.map((item) => item.id) }), "help.news.seen");
  }, [opened, seen, companyId, quietly]);
  if (opened === null) return news === "failed" ? <NewsList feed={null} /> : <Skeleton className="h-40" />;
  return <NewsList feed={opened} />;
}

export function NewsList({ feed }: { feed: NewsFeed | null }) {
  return (
    <div className="grid gap-3">
      {feed === null ? (
        <p role="status" className="rounded-2xl border border-border bg-muted/30 p-4 text-sm text-muted-foreground">
          The latest updates didn&rsquo;t load here. Nothing else is affected, and they are all on the updates page.
        </p>
      ) : feed.items.length === 0 ? (
        <p className="rounded-2xl border border-border bg-muted/30 p-4 text-sm text-muted-foreground">No updates yet. New ones will be listed here.</p>
      ) : (
        <ul className="grid gap-2">
          {feed.items.map((item) => (
            <li key={item.id} className="grid min-w-0 gap-1.5 rounded-2xl border border-border bg-card p-4">
              <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                <time dateTime={item.date}>{formatShipped(item.date)}</time>
                {item.category ? <span className="rounded-full bg-brand-500/10 px-2 py-0.5 font-medium text-brand-300">{item.category}</span> : null}
                {item.area ? <span>{item.area}</span> : null}
                {item.isNew ? <span className="rounded-full bg-muted px-2 py-0.5 font-medium text-strong">New to you</span> : null}
              </p>
              <h3 className="text-sm font-semibold [overflow-wrap:anywhere] text-strong">
                <a href={newsHref(item)} target="_blank" rel="noreferrer" className="rounded-sm underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500">
                  {item.title}
                  <span className="sr-only"> (opens in a new tab)</span>
                </a>
              </h3>
              <p className="text-sm leading-relaxed [overflow-wrap:anywhere] text-muted-foreground">{item.body}</p>
              {item.who ? <p className="text-xs text-muted-foreground">Who it&rsquo;s for: {item.who}</p> : null}
              {item.steps.length ? (
                <details className="text-sm">
                  <summary className="inline-flex min-h-9 cursor-pointer items-center rounded-md font-medium text-brand-300 focus-visible:outline-2 focus-visible:outline-brand-500">How to use it</summary>
                  <ol className="grid list-decimal gap-1 pb-1 pl-5 leading-relaxed text-strong">
                    {item.steps.map((step) => (
                      <li key={step} className="[overflow-wrap:anywhere]">
                        {step}
                      </li>
                    ))}
                  </ol>
                </details>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      <a href={newsHref()} target="_blank" rel="noreferrer" className="inline-flex min-h-9 items-center gap-1 justify-self-start rounded-md px-1 text-sm font-medium text-brand-300 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500">
        See every update
        <ArrowUpRight className="size-4" aria-hidden />
        <span className="sr-only"> (opens in a new tab)</span>
      </a>
    </div>
  );
}
