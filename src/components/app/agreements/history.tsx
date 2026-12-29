"use client";

/**
 * One agreement's history: its versions as papers, what changed in the one picked, and what people did. A saved version never
 * changes, and approval and signatures name the exact one they were given. What happened is listed, never the document's words.
 */
import { useQuery } from "convex/react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { Answer, Choice, FOCUS, IconTile, plainText, Side, TRACE, WHITE, Who } from "@/components/app/agreements/look";
import { signingsFor } from "@/components/app/agreements/facts";
import { SmallPaper } from "@/components/app/agreements/paper";
import type { Detail } from "@/components/app/agreements/types";
import { useCompany } from "@/components/app/company";
import { FilesIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { withWhom } from "@/lib/app/agreement-words";
import { agreementPath, when } from "@/lib/app/agreements";
import { useStableQuery } from "@/lib/app/stable-query";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";

const BY: Record<string, string> = { assistant: "Selestial, in Chat", agent: "an agent, as asked", system: "Selestial", member: "a team member" };
type Version = Detail["versions"][number];

const marksOf = (detail: Detail, row: Version) => [row.version === detail.approvedVersion ? "approved" : null, row.version === detail.sentVersion ? "sent" : null, row.version === detail.signedVersion ? "signed" : null].filter(Boolean).join(", ");
const what = (row: Version) => (row.note && row.note !== "Answers recorded" ? row.note.replace(/^Changed: /, "") : row.version === 1 ? "First draft" : "Answers given");

/** The lines that differ between two versions. Unchanged ones are left out of a long document. */
function Changes({ detail, from, to }: { detail: Detail; from: number; to: number }) {
  const { companyId } = useCompany();
  const diff = useStableQuery(api.companyAgreements.compare, { companyId, agreementId: detail.id, from, to });
  if (!diff) return <Skeleton className="h-28 rounded-2xl" aria-busy />;
  const lines = diff.lines.filter((line) => line.kind !== "same" && line.text.trim());
  const count = Math.max(diff.added, diff.removed);
  return (
    <div className="grid gap-3">
      <h2 className="text-lg font-semibold tracking-[-0.03em] text-strong">{lines.length === 0 ? "Nothing in the words changed." : `${count} line${count === 1 ? "" : "s"} changed.`}</h2>
      <ul className="grid max-h-[26rem] gap-2 overflow-y-auto text-[0.95rem] leading-relaxed">
        {lines.map((line, index) => (
          <li key={index} className={cn("rounded-lg px-2.5 py-1.5", line.kind === "added" ? "bg-brand-500/[.09] text-strong dark:bg-brand-500/25" : "text-muted-foreground line-through decoration-muted-foreground/50")}>
            <span className="sr-only">{line.kind === "added" ? "Added: " : "Taken out: "}</span>
            {line.text.replace(/^#+\s/, "").replace(/\[\[TO CONFIRM:\s*([^\]]+?)\s*\]\]/g, "[$1]")}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function HistoryView({ detail }: { detail: Detail }) {
  const { companyId, timezone } = useCompany();
  const router = useRouter();
  const activity = useQuery(api.companyAgreements.activity, { companyId, agreementId: detail.id });
  const latest = detail.versions[0]?.version ?? 1;
  const [picked, setPicked] = useState(latest);
  const [toLatest, setToLatest] = useState(false);
  const [all, setAll] = useState(false);
  const [source, setSource] = useState(false);
  // The latest is the one picked, so on a phone the strip starts at its end.
  const strip = useRef<HTMLUListElement>(null);
  useEffect(() => {
    if (strip.current) strip.current.scrollLeft = strip.current.scrollWidth;
  }, []);
  const row = detail.versions.find((entry) => entry.version === picked) ?? detail.versions[0];
  // The last few, oldest first, as they were made. Every one is in the list behind "All versions".
  const shown = detail.versions.slice(0, 4).reverse();
  const from = toLatest ? picked : picked - 1;
  const to = toLatest ? latest : picked;
  const read = (version: number) => router.push(`${agreementPath(detail.id)}${version === latest ? "" : `?version=${version}`}`);
  const template = detail.sourceTemplate;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
      <Answer over={withWhom(detail)} title={`${detail.versions.length} version${detail.versions.length === 1 ? "" : "s"}.`} back={{ href: agreementPath(detail.id), label: "Back to the agreement" }} />
      <div className="grid gap-5 @4xl/main:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
        <div className="grid min-w-0 content-start gap-4">
          <ul aria-label="Versions" ref={strip} className="flex gap-2 overflow-x-auto p-1">
            {shown.map((entry) => {
              const on = entry.version === picked;
              const marks = marksOf(detail, entry);
              return (
                <li key={entry.version} className="shrink-0">
                  <button type="button" aria-pressed={on} onClick={() => (setPicked(entry.version), setToLatest(false))} className={cn("grid w-42 justify-items-center gap-3 rounded-3xl p-3.5 text-center", FOCUS, on ? cn(WHITE, TRACE) : "hover:bg-white/50 dark:hover:bg-white/5")}>
                    <SmallPaper over={entry.unresolved ? `${entry.unresolved} blank${entry.unresolved === 1 ? "" : "s"}` : "No blanks"} figure={`v${entry.version}`} signings={entry.version === detail.version.version && marks.includes("sent") ? signingsFor(detail, timezone) : []} />
                    <span className="min-w-0 max-w-full">
                      <span className="line-clamp-2 text-sm leading-tight font-semibold tracking-[-0.015em] text-strong">{what(entry)}</span>
                      <span className="mt-1 block text-xs text-muted-foreground">
                        {when(entry.createdAt, timezone)}
                        {marks ? `, ${marks}` : ""}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          <section aria-label={`Version ${picked}`} className={cn("grid gap-4 rounded-3xl p-5 sm:p-6", WHITE)}>
            {from >= 1 && from !== to ? (
              <Changes detail={detail} from={from} to={to} />
            ) : (
              <h2 className="text-lg font-semibold tracking-[-0.03em] text-strong">{picked === 1 ? "Where it started." : "This is the latest."}</h2>
            )}
            <p className={plainText}>
              {toLatest ? `Version ${picked} beside version ${latest}. ` : ""}Version {row.version} was saved by {BY[row.author] ?? "a team member"} on {when(row.createdAt, timezone)}. Fingerprint {row.hash}.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" onClick={() => read(picked)}>
                Read this version
              </Button>
              {picked !== latest ? (
                <Button variant="outline" aria-pressed={toLatest} onClick={() => setToLatest((value) => !value)}>
                  {toLatest ? "What changed in it" : "Compare to now"}
                </Button>
              ) : null}
              {detail.versions.length > shown.length ? (
                <Button variant="ghost" onClick={() => setAll(true)}>
                  All {detail.versions.length} versions
                </Button>
              ) : null}
            </div>
          </section>
        </div>
        <div className="grid min-w-0 content-start gap-3">
          <section aria-label="What happened" className={cn("rounded-3xl p-5 sm:p-6", WHITE)}>
            <h2 className="text-lg font-semibold tracking-[-0.03em] text-strong">What happened</h2>
            {!activity ? (
              <Skeleton className="mt-3 h-40 rounded-2xl" aria-busy />
            ) : activity.length === 0 ? (
              <p className={cn(plainText, "mt-2")}>Nothing yet.</p>
            ) : (
              <ul className="mt-2 max-h-[32rem] divide-y divide-[rgb(33_26_53/.08)] overflow-y-auto dark:divide-white/10">
                {activity.map((entry) => (
                  <li key={entry.id} className="flex items-center gap-3 py-2.5 text-sm">
                    <Who name={entry.who} className="size-8 text-[0.7rem]" />
                    <span className="min-w-0 flex-1 leading-snug text-strong">
                      <span className="font-semibold">{entry.who}</span> {entry.text}
                      {entry.version ? ` (version ${entry.version})` : ""}
                    </span>
                    <time className="shrink-0 text-muted-foreground" dateTime={new Date(entry.at).toISOString()}>
                      {when(entry.at, timezone).replace(/, \d{4}$/, "")}
                    </time>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <Choice picture={<IconTile icon={FilesIcon} />} title={template ? (template.kind === "company" ? "From your template" : "From a Selestial starting text") : detail.origin === "upload" ? "From a file you added" : "Written from scratch"} detail={template?.kind === "company" ? `Version ${template.version}, its own copy` : template ? detail.typeLabel : undefined} onPress={() => setSource(true)} />
        </div>
      </div>

      <Side open={all} onClose={() => setAll(false)} title="All versions" lead="A saved version never changes.">
        <ul className="divide-y divide-border">
          {detail.versions.map((entry) => (
            <li key={entry.version} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
              <span className="min-w-0 flex-1 basis-48">
                <span className="block font-semibold text-strong">
                  Version {entry.version}
                  {marksOf(detail, entry) ? <span className="font-medium text-brand-700 dark:text-brand-300">, {marksOf(detail, entry)}</span> : null}
                </span>
                <span className="block text-muted-foreground">
                  {what(entry)}. {when(entry.createdAt, timezone)}
                  {entry.unresolved ? `, ${entry.unresolved} blank` : ""}
                </span>
              </span>
              <span className="flex gap-2">
                <Button size="sm" variant="outline" onClick={() => (setPicked(entry.version), setToLatest(false), setAll(false))}>
                  What changed
                </Button>
                <Button size="sm" variant="ghost" onClick={() => read(entry.version)}>
                  Read
                </Button>
              </span>
            </li>
          ))}
        </ul>
      </Side>
      <Side open={source} onClose={() => setSource(false)} title="Where the words came from">
        <div className="grid gap-4">
          <p className={plainText}>{template ? "A copy of these parts is kept with the agreement. Changing the template later never changes this document." : "There are no parts from a template behind this one."}</p>
          {detail.clauses.length ? (
            <ol className="divide-y divide-border text-sm">
              {detail.clauses.map((clause) => (
                <li key={clause.key} className="flex justify-between gap-3 py-2.5">
                  <span className="text-strong">{detail.kitClauses.find((entry) => entry.key === clause.key)?.title ?? clause.key}</span>
                  <span className="text-muted-foreground">version {clause.version}</span>
                </li>
              ))}
            </ol>
          ) : null}
        </div>
      </Side>
    </div>
  );
}
