"use client";

/** Opportunities (docs/prospector/08-five-views.md): open bids by when they close, then signals. What is a request and what is only a reason to look is said on every row. */
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import type { ReactNode } from "react";

import { ListSearch, useListSearch, ViewTabs } from "@/components/app/agentic/list-toolbar";
import { useOpenRecord } from "@/components/app/agentic/record-split";
import { useCompany } from "@/components/app/company";
import { RecordBeside } from "@/components/app/records/beside";
import { useNow } from "@/components/app/use-now";
import { Bell } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/selection";
import { ago } from "@/lib/app/format";
import { useStableQuery } from "@/lib/app/stable-query";
import { useDebounced } from "@/lib/app/use-debounced";

import { api } from "../../../../../convex/_generated/api";
import { OpenRecord } from "./business";
import { deadlineShort, toneOf } from "./deadline";
import { SOURCES_PATH, useShell, ViewsFrame } from "./frame";
import { Evidence, LIST, ListRow, Nothing, RowsWaiting } from "./parts";

type Answer = FunctionReturnType<typeof api.prospectorDiscover.opportunities>;
type Kind = "all" | "bids" | "signals";
type Show = "current" | "tracked" | "dismissed";

export function OpportunitiesView() {
  return (
    <ViewsFrame view="opportunities">
      <Opportunities />
    </ViewsFrame>
  );
}

const set = (key: string, value: string | null) => {
  const url = new URL(window.location.href);
  if (value) url.searchParams.set(key, value);
  else url.searchParams.delete(key);
  window.history.replaceState(null, "", `${url.pathname}${url.search}`);
};

function Opportunities() {
  const { companyId, timezone } = useCompany();
  const { watches } = useShell();
  const now = useNow();
  const params = useSearchParams();
  const asked = params.get("kind");
  const kind: Kind = asked === "bids" || asked === "signals" ? asked : "all";
  const shown = params.get("show");
  const show: Show = shown === "tracked" || shown === "dismissed" ? shown : "current";
  const [search, setSearch] = useListSearch();
  const term = useDebounced(search.trim(), 250);
  const { openId, open, close } = useOpenRecord();
  const answer = useStableQuery(api.prospectorDiscover.opportunities, { companyId, view: kind, show, ...(term ? { search: term } : {}) });
  const count = (id: Kind) => answer?.counts[id];
  return (
    <RecordBeside
      openId={openId}
      label="Opportunity"
      back="Opportunities"
      onClose={close}
      record={openId ? <OpenRecord id={openId} onMoved={open} /> : null}
      list={
        <div className="@container/list grid min-w-0 gap-3">
          <p className="text-sm text-muted-foreground">An open bid is a published request for cleaning. A signal is a reason to look.</p>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <ListSearch label="Search opportunities" placeholder="Find a bid or a business" value={search} onChange={setSearch} className="max-sm:basis-full sm:max-w-none" />
            <Select<Show> aria-label="Which ones" value={show} onValueChange={(next) => set("show", !next || next === "current" ? null : next)} options={[{ value: "current", label: "Current" }, { value: "tracked", label: "Following" }, { value: "dismissed", label: "Dismissed" }]} className="w-36 max-sm:flex-1" />
            <Button variant="outline" className="min-h-11 max-sm:flex-1 sm:min-h-10" onClick={watches}>
              <Bell aria-hidden /> Watches
            </Button>
          </div>
          <ViewTabs
            label="Which opportunities"
            value={kind}
            views={[
              { id: "all", label: "All", count: count("all") },
              { id: "bids", label: "Open bids", count: count("bids") },
              { id: "signals", label: "Buying signals", count: count("signals") },
            ]}
            onChange={(next) => set("kind", next === "all" ? null : next)}
          />
          {answer?.checked && !answer.checked.ok && answer.rows.length ? (
            <p role="status" className="rounded-2xl bg-brand-500/[.07] px-4 py-3 text-sm text-strong dark:bg-brand-500/20">
              {answer.checked.problem} Bids shown are from before{now ? `, and may be ${ago(answer.checked.at, now, timezone)} old` : ""}.
            </p>
          ) : null}
          {answer === undefined ? (
            <RowsWaiting label="Loading opportunities" />
          ) : answer.empty ? (
            <WhyEmpty empty={answer.empty} onSeeAll={() => (set("kind", null), set("show", null), setSearch(""))} onClearSearch={() => setSearch("")} onWatches={watches} />
          ) : (
            <>
              <p role="status" className="sr-only">
                {answer.rows.length} shown
              </p>
              <ul aria-label="Opportunities" className={LIST}>
                {answer.rows.map((row) => (
                  <ListRow
                    key={row.id}
                    id={row.id}
                    open={row.id === openId}
                    segment={row.evidence === "signal" ? null : "property_management"}
                    title={row.title}
                    detail={row.who}
                    place={[deadlineShort(row, timezone, now), row.place, row.aboutMiles !== null ? `about ${row.aboutMiles} mi` : null].filter(Boolean).join(" · ")}
                    badge={
                      <span className="flex flex-wrap items-center gap-1.5">
                        <Evidence tone={toneOf(row.evidence)}>{row.label}</Evidence>
                        {row.changed ? <Evidence tone="check">Changed</Evidence> : row.tracked ? <Evidence tone="quiet">Following</Evidence> : null}
                      </span>
                    }
                    onOpen={() => open(row.id)}
                  />
                ))}
              </ul>
              {answer.more ? <p className="px-1 text-sm text-muted-foreground">{answer.more} more. Search to narrow them down.</p> : null}
            </>
          )}
        </div>
      }
    />
  );
}

function WhyEmpty({ empty, onSeeAll, onClearSearch, onWatches }: { empty: NonNullable<Answer["empty"]>; onSeeAll: () => void; onClearSearch: () => void; onWatches: () => void }) {
  const REMEDY: Record<NonNullable<Answer["empty"]>["remedies"][number], ReactNode> = {
    clear_search: <Button variant="primary" className="min-h-11" onClick={onClearSearch}>Clear the search</Button>,
    see_all: <Button variant="outline" className="min-h-11" onClick={onSeeAll}>See everything current</Button>,
    watches: <Button variant="primary" className="min-h-11" onClick={onWatches}>See watches</Button>,
    sources: <Button variant="outline" className="min-h-11" render={<Link href={SOURCES_PATH} />}>Sources & coverage</Button>,
  };
  return (
    <Nothing title={empty.title} words={empty.words}>
      {empty.remedies.map((remedy) => <span key={remedy} className="contents">{REMEDY[remedy]}</span>)}
    </Nothing>
  );
}
