"use client";

/** Sources & coverage (docs/prospector/08-five-views.md): where businesses, bids and contacts come from, how much of the area is loaded, and what became of the last searches, step by step. */
import type { FunctionReturnType } from "convex/server";
import type { ReactNode } from "react";

import { useCompany } from "@/components/app/company";
import { Answer as PageAnswer } from "@/components/app/agreements/look";
import { StatusPill } from "@/components/app/agentic/status";
import { Skeleton } from "@/components/ui/skeleton";
import { useStableQuery } from "@/lib/app/stable-query";

import { api } from "../../../../../convex/_generated/api";
import { dateLabel, plural, PROSPECTOR_PATH } from "../shared";
import { SOURCES_PATH } from "./frame";
import { LIST } from "./parts";

export function SourcesView() {
  const { companyId, timezone } = useCompany();
  const data = useStableQuery(api.prospectorDiscover.sources, { companyId });
  return (
    <div className="grid min-w-0 gap-5">
      <PageAnswer page={SOURCES_PATH} name="Sources & coverage" back={{ href: PROSPECTOR_PATH, label: "Back to Prospector" }} title="Where Prospector’s businesses, bids and contacts come from." />
      {!data ? <Skeleton className="h-96 rounded-3xl" aria-label="Loading sources" /> : <Body data={data} timezone={timezone} />}
    </div>
  );
}

type Data = FunctionReturnType<typeof api.prospectorDiscover.sources>;

const COVERAGE: Record<Data["directory"]["state"], { label: string; tone: "ok" | "waiting" | "off" }> = {
  all: { label: "Your whole area", tone: "ok" },
  part: { label: "Part of your area", tone: "waiting" },
  none: { label: "Not loaded yet", tone: "waiting" },
  off: { label: "Off", tone: "off" },
  stopped: { label: "Stopped for now", tone: "waiting" },
  no_area: { label: "No area set", tone: "waiting" },
};
const TONE = { ok: "done", waiting: "attention", off: "neutral" } as const;

function Source({ name, state, tone, children }: { name: string; state: string; tone: keyof typeof TONE; children: ReactNode }) {
  return (
    <li className="grid gap-1 px-4 py-4 sm:px-5">
      <p className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-base font-semibold text-strong">{name}</span>
        <StatusPill tone={TONE[tone]} label={state} />
      </p>
      <div className="grid gap-1 text-sm text-muted-foreground">{children}</div>
    </li>
  );
}

function Body({ data, timezone }: { data: Data; timezone: string }) {
  const { directory, bids } = data;
  const coverage = COVERAGE[directory.state];
  return (
    <>
      <ul aria-label="Sources" className={LIST}>
        <Source name="Local businesses" state={coverage.label} tone={coverage.tone}>
          {directory.loaded ? (
            <p>
              {directory.loaded.toLocaleString()} of {plural(directory.parts, "map square")} loaded, about {directory.businesses.toLocaleString()} businesses, as of {dateLabel(directory.oldest!.at, timezone)}.
            </p>
          ) : (
            <p>Free listings of physical places, from Overture Maps. Your own list and what Prospector finds always show, whatever this says.</p>
          )}
        </Source>
        <Source name="Public cleaning contracts" state={bids.state === "on" ? "On" : bids.state === "off" ? "Off" : bids.state === "stopped" ? "Stopped for now" : "Waiting"} tone={bids.state === "on" ? "ok" : bids.state === "off" ? "off" : "waiting"}>
          <p>Federal requests from SAM.gov, free. State, county and city bids aren’t in it: a watch looks for those.</p>
          {bids.last ? <p>{bids.last.ok ? `Read ${dateLabel(bids.last.at, timezone)}: ${plural(bids.last.kept, "cleaning notice")} across the country.` : `${bids.last.problem} Last tried ${dateLabel(bids.last.at, timezone)}.`}</p> : bids.state === "waiting" ? <p>{bids.words}</p> : null}
        </Source>
        {data.contacts.map((source) => (
          <Source key={source.key} name={source.key === "hunter" ? "Contacts and addresses (Hunter)" : source.name} state={source.stateWords} tone={source.usable ? "ok" : source.state === "awaiting_access" || source.state === "not_configured" ? "off" : "waiting"}>
            <p>{source.words}</p>
          </Source>
        ))}
      </ul>
      {data.searches.length ? (
        <section aria-labelledby="searches" className="grid gap-3">
          <h2 id="searches" className="font-heading type-section text-strong">
            What became of the last searches
          </h2>
          <ul className="grid gap-3 @3xl/main:grid-cols-2">
            {data.searches.map((search) => (
              <li key={search.id} className="rounded-3xl white-box px-5 py-4 text-sm">
                <p className="font-semibold text-strong">
                  {dateLabel(search.at, timezone)}
                  {search.places.length ? `, ${search.places.slice(0, 3).join("; ")}` : ""}
                </p>
                <dl className="mt-2 grid gap-1">
                  {search.steps
                    .filter((step) => step.count !== 0 || step.words === "Suitable" || step.words === "Sent back by the source")
                    .map((step, i) => (
                      <div key={i} className="flex justify-between gap-4">
                        <dt className={step.words === "Suitable" ? "font-semibold text-strong" : "text-muted-foreground"}>{step.words}</dt>
                        <dd className="tabular-nums">{step.count < 0 ? `−${-step.count}` : step.count}</dd>
                      </div>
                    ))}
                </dl>
                {search.problem ? <p className="mt-2 text-muted-foreground">{search.problem}</p> : null}
              </li>
            ))}
          </ul>
          <p className="text-xs text-muted-foreground">If you ask Selestial about one, this says which: {data.reference}</p>
        </section>
      ) : null}
      <p className="text-xs text-pretty text-muted-foreground">
        {directory.notice.words}{" "}
        {directory.notice.links.map((link, i) => (
          <span key={link.href}>
            {i ? ", " : ""}
            <a href={link.href} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2 hover:text-strong">
              {link.label}
            </a>
          </span>
        ))}
        .
      </p>
    </>
  );
}
