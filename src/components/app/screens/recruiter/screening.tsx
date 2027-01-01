"use client";

import { useMutation, useQueries, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { useMemo, useState } from "react";

import { useCompany } from "@/components/app/company";
import { FormError, TextInput, useRun } from "@/components/app/form";
import { Loading, LoadProblem } from "@/components/app/load-problem";
import { Select } from "@/components/ui/selection";
import { PageHeader, Panel } from "@/components/app/shell";
import { Sparkles } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { matchWords } from "../../../../../convex/lib/recruiter/match/evaluate";
import type { Standing } from "../../../../../convex/lib/recruiter/match/shapes";
import { StandingBadge } from "./match";
import { CriteriaList, matchesSearch, RECOMMENDATION, STAGE_WORDS, type Screening } from "./shared";

/**
 * Screening: each submitted application with Recruiter's reading against the role's criteria. Recruiter
 * suggests; a person decides. No protected characteristic is ever a criterion. A role with screening the Owner
 * approved (role-screening.tsx) also shows how the applicant fits it; one without shows no score.
 */
/** `embedded`: shown inside another tab (Applicants, Recruiter's Playbook), without its own page heading. */
export function ScreeningScreen({ embedded = false, search, everyone = false }: { embedded?: boolean; search?: string; /** Read page by page over everyone waiting, once the company's searchable list is whole. */ everyone?: boolean } = {}) {
  const { companyId } = useCompany();
  const [stops, setStops] = useState<string[]>([]);
  const listed = useQuery(api.applications.screeningQueue, everyone ? "skip" : { companyId });
  const pages = useReviewPages(everyone, stops);
  const all: ReviewRow[] | undefined = everyone ? pages.rows : listed;
  const queue = all?.filter((row) => matchesSearch(search, row.name, row.role));
  if (!queue) {
    return (
      <>
        {embedded ? null : <PageHeader title="Screening" lead="Recruiter reads each submitted application against the role. A person decides." />}
        {pages.failed ? <LoadProblem card title="The people waiting for a decision didn’t load.">Try again.</LoadProblem> : <Loading title="The people waiting for a decision didn’t load."><Skeleton className="h-96 rounded-2xl" /></Loading>}
      </>
    );
  }
  return (
    <>
      {embedded ? null : <PageHeader title="Screening" lead="Recruiter reads each submitted application against the role. A person decides." />}
      {pages.failed ? <LoadProblem title="Part of the list didn’t load." className="mb-4">Somebody waiting for you may be missing from it.</LoadProblem> : null}
      {queue.length === 0 ? (
        <Panel>
          <p className="py-8 text-center text-sm text-muted-foreground">{all && all.length > 0 ? "Nobody waiting for a decision matches." : "No submitted applications are waiting. They appear here as applicants finish the form."}</p>
        </Panel>
      ) : (
        <div className="grid gap-5">
          {queue.map((row) => (
            <ScreeningCard key={row.applicationId} row={row} />
          ))}
          {pages.next ? <div className="text-center"><Button size="sm" variant="outline" onClick={() => setStops([...stops, pages.next!])}>Show more</Button></div> : null}
        </div>
      )}
    </>
  );
}

type ReviewRow = Pick<FunctionReturnType<typeof api.applications.screeningQueue>[number], "applicationId" | "name" | "role" | "stage" | "screening"> & { match?: { low: number; high: number } | null; standing?: Standing };

function useReviewPages(on: boolean, stops: string[]): { rows: ReviewRow[] | undefined; next: string | null; failed: boolean } {
  const { companyId } = useCompany();
  const queries = useMemo(() => (on ? Object.fromEntries([null, ...stops].map((after, index) => [String(index), { query: api.applicantSearch.review, args: { companyId, after, ...(stops[index] !== undefined ? { through: stops[index] } : {}) } }])) : {}), [companyId, on, stops]);
  const got = useQueries(queries) as Record<string, FunctionReturnType<typeof api.applicantSearch.review> | Error | undefined>;
  const pages = [null, ...stops].map((_, index) => got[String(index)]).filter((page): page is FunctionReturnType<typeof api.applicantSearch.review> => page !== undefined && !(page instanceof Error));
  const failed = on && Object.values(got).some((page) => page instanceof Error);
  if (!on || !pages.length) return { rows: undefined, next: null, failed };
  return { rows: pages.flatMap((page) => page.rows), next: pages.length === stops.length + 1 ? pages[pages.length - 1].next : null, failed };
}

function ScreeningCard({ row }: { row: ReviewRow }) {
  const { companyId, role } = useCompany();
  const decide = useMutation(api.applications.decide);
  const rescreen = useMutation(api.applications.rescreen);
  const ask = useMutation(api.applications.askApplicant);
  const { busy, error, run } = useRun();
  const [mode, setMode] = useState<null | "hold" | "reject" | "ask">(null);
  const [reason, setReason] = useState("");
  const [rejectReason, setRejectReason] = useState<"requirement_not_met" | "not_selected" | "no_response" | "other">("not_selected");
  const screening = row.screening as Screening | null;
  const applicationId = row.applicationId as Id<"applications">;
  const canDecide = role !== "office" && (row.stage === "screening" || row.stage === "interview" || row.stage === "decision_pending");
  const tally = screening ? { meets: screening.results.filter((r) => r.outcome === "meets").length, total: screening.results.filter((r) => r.outcome !== "not_applicable").length } : null;
  return (
    <Panel>
      <div className="grid gap-4 @3xl/main:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
        <div className="grid content-start gap-3">
          <div>
            <Link href={`/app/agents/recruiter/applicants?open=${row.applicationId}`} className="font-heading text-lg tracking-tight text-strong hover:underline">
              {row.name ?? "Name not known"}
            </Link>
            <p className="text-sm text-muted-foreground">
              {row.role ?? "No role"} · {STAGE_WORDS[row.stage]}
            </p>
            {row.standing && row.standing !== "not_scored" ? (
              <p className="mt-1.5 flex flex-wrap items-center gap-2 text-sm">
                <StandingBadge standing={row.standing} />
                {row.match ? <span className="tabular-nums text-muted-foreground">Role match: {matchWords(row.match)}</span> : null}
              </p>
            ) : null}
          </div>
          {screening ? (
            <>
              <div className={cn("rounded-xl border px-3 py-2.5", RECOMMENDATION[screening.recommendation].tone)}>
                <p className="flex items-center gap-1.5 text-2xs font-semibold text-brand-300">
                  <Sparkles className="size-3.5" aria-hidden /> Recruiter&apos;s reading
                </p>
                <p className="mt-1 text-sm font-medium text-strong">{RECOMMENDATION[screening.recommendation].label}</p>
                <p className="mt-0.5 text-sm text-muted-foreground">{screening.summary.suggestedNextStep}</p>
              </div>
              {tally ? (
                <div>
                  <div className="flex justify-between text-xs text-muted-foreground">
                    <span>Criteria met</span>
                    <span className="tabular-nums">
                      {tally.meets} of {tally.total}
                    </span>
                  </div>
                  <div className="mt-1 flex h-1.5 gap-0.5 overflow-hidden rounded-full">
                    {screening.results
                      .filter((r) => r.outcome !== "not_applicable")
                      .map((r) => (
                        <span key={r.key} className={cn("flex-1", r.outcome === "meets" ? "bg-success" : r.outcome === "does_not_meet" ? "bg-destructive" : "bg-warning")} />
                      ))}
                  </div>
                </div>
              ) : null}
              <dl className="grid gap-1 text-sm">
                <div>
                  <dt className="text-xs text-muted-foreground">Experience</dt>
                  <dd className="text-strong">{screening.summary.experience || "Not stated"}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">Availability</dt>
                  <dd className="text-strong">{screening.summary.availability || "Not stated"}</dd>
                </div>
              </dl>
              {screening.summary.concerns.length ? (
                <div className="flex flex-wrap gap-1">
                  {screening.summary.concerns.map((concern) => (
                    <Badge key={concern} variant="warning" size="sm">
                      {concern}
                    </Badge>
                  ))}
                </div>
              ) : null}
              {screening.missing.length ? <p className="text-xs text-warning-foreground">Missing: {screening.missing.join(", ")}</p> : null}
              {screening.contradictions.length ? <p className="text-xs text-warning-foreground">Contradictions: {screening.contradictions.join("; ")}</p> : null}
            </>
          ) : (
            <p className="text-sm text-muted-foreground">Not screened yet.</p>
          )}
        </div>
        <div className="grid content-start gap-3">
          {screening ? <CriteriaList results={screening.results} /> : null}
          {canDecide ? (
            <div className="grid gap-2 border-t border-border pt-3">
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="primary" loading={busy} onClick={() => void run(() => decide({ companyId, applicationId, decision: "interview" }))}>
                  Invite to interview
                </Button>
                <Button size="sm" variant="outline" loading={busy} onClick={() => void run(() => decide({ companyId, applicationId, decision: "offer" }))}>
                  Make an offer
                </Button>
                <Button size="sm" variant="outline" onClick={() => setMode(mode === "ask" ? null : "ask")}>
                  Ask the applicant
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setMode(mode === "hold" ? null : "hold")}>
                  Hold
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setMode(mode === "reject" ? null : "reject")}>
                  Decline
                </Button>
                <Button size="sm" variant="ghost" loading={busy} onClick={() => void run(() => rescreen({ companyId, applicationId }))}>
                  Screen again
                </Button>
              </div>
              {mode ? (
                <form
                  className="flex flex-wrap items-center gap-2"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void run(async () => {
                      if (mode === "ask") await ask({ companyId, applicationId, question: reason });
                      else await decide({ companyId, applicationId, decision: mode, reason, ...(mode === "reject" ? { rejectReason, tellApplicant: true } : {}) });
                      setMode(null);
                      setReason("");
                    });
                  }}
                >
                  {mode === "reject" ? (
                    <Select value={rejectReason} onValueChange={(next) => setRejectReason((next ?? "") as typeof rejectReason)} options={[{ value: "not_selected", label: "Not selected" }, { value: "requirement_not_met", label: "A requirement is not met" }, { value: "no_response", label: "No response" }, { value: "other", label: "Other" }]} aria-label="Why" />
                  ) : null}
                  <TextInput aria-label={mode === "ask" ? "Question" : "Reason"} placeholder={mode === "ask" ? "What should Recruiter ask?" : "The reason, for the record"} value={reason} onChange={(event) => setReason(event.target.value)} className="min-w-0 flex-1" />
                  <Button type="submit" size="sm" variant={mode === "reject" ? "destructive-outline" : "outline"} loading={busy} disabled={!reason.trim()}>
                    {mode === "ask" ? "Send question" : mode === "hold" ? "Hold" : "Decline"}
                  </Button>
                </form>
              ) : null}
              <p className="text-xs text-muted-foreground">Recruiter suggests; you decide. Every decline is made by a person, with the reason recorded.</p>
            </div>
          ) : null}
          <FormError message={error} />
        </div>
      </div>
    </Panel>
  );
}
