"use client";

/**
 * One applicant beside the list: who they are, what the role requires of them, and what they need now, which is the same "Your
 * turn" their own page has (turn.tsx), with the same confirmations. Everything else about them is one press away on that page.
 */
import { useQuery } from "convex/react";
import Link from "next/link";

import { RoundPress, Who } from "@/components/app/agreements/look";
import { useCompany } from "@/components/app/company";
import { RecordStatus, type RecordTone } from "@/components/app/records/list";
import { formatPhone } from "@/components/app/texting/context";
import { Phone } from "@/components/icons";
import { buttonClasses } from "@/components/ui/button-variants";
import { Skeleton } from "@/components/ui/skeleton";
import { whenLabel } from "@/lib/app/format";
import { pointsWords } from "@/lib/app/recruiter/front";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { Mark, type MarkState } from "./pieces";
import { STAGE_WORDS, type Stage } from "./shared";
import { isOpen, YourTurn } from "./turn";

/** How far along they are, in the stage's own words. What waits for a person is said so beside it, never by its colour alone. */
export function StagePill({ stage, yours }: { stage: Stage; yours: boolean }) {
  const tone: RecordTone = stage === "closed" || stage === "withdrawn" ? "quiet" : yours ? "yours" : stage === "accepted" || stage === "onboarding_handoff" ? "done" : "going";
  return <RecordStatus tone={tone} label={STAGE_WORDS[stage]} title={yours ? "Waiting for you" : undefined} />;
}

export function ApplicantPeek({ applicationId, now, timezone, full }: { applicationId: Id<"applications">; now: number; timezone: string; /** Their own page's address. */ full: string }) {
  const { companyId } = useCompany();
  const detail = useQuery(api.applications.get, { companyId, applicationId });
  if (detail === undefined)
    return (
      <div className="grid gap-4" role="status" aria-busy="true" aria-label="Loading the applicant">
        <Skeleton className="h-14 rounded-2xl" />
        <Skeleton className="h-28 rounded-2xl" />
        <Skeleton className="h-56 rounded-3xl" />
      </div>
    );
  if (detail === null)
    return (
      <p role="status" className="text-sm leading-relaxed text-muted-foreground">
        This applicant isn’t available. They may have been removed, or belong to a company you aren’t signed in to.
      </p>
    );
  const name = detail.detailsRemoved ? "Details removed" : (detail.applicant?.name ?? detail.name ?? "Name not known");
  const phone = detail.detailsRemoved ? null : (detail.applicant?.phone ?? null);
  const needed = detail.match?.current.results.filter((row) => row.use !== "preferred" && row.state !== "not_applicable") ?? [];
  const points = detail.match && detail.match.current.low !== null && detail.match.current.high !== null ? { low: detail.match.current.low, high: detail.match.current.high } : null;
  const yours = isOpen(detail) && (detail.withPerson || detail.nextAction?.by === "owner");
  return (
    <div className="grid gap-5" data-testid="applicant-peek">
      <div className="flex items-start gap-3.5">
        <Who name={name} className="size-13 text-lg" />
        <div className="min-w-0 flex-1">
          <h2 className="text-xl leading-tight font-semibold tracking-[-0.04em] text-strong">{name}</h2>
          <p className="mt-0.5 text-sm text-muted-foreground">{detail.role ?? detail.roleSeen ?? "No role yet"}</p>
          <p className="mt-2">
            <StagePill stage={detail.stage} yours={yours} />
          </p>
        </div>
        {phone ? <RoundPress icon={Phone} label={`Call ${formatPhone(phone)}`} href={`tel:${phone}`} /> : null}
      </div>
      <YourTurn key={applicationId} detail={detail} now={now} timezone={timezone} />
      {needed.length || points ? (
        <section aria-label="What the role asks" className="grid gap-2.5">
          <h3 className="flex items-baseline justify-between gap-3 text-sm font-semibold text-strong">
            What the role asks
            {points ? <span className="font-medium text-muted-foreground tabular-nums">{pointsWords(points)} role match</span> : null}
          </h3>
          <ul className="grid gap-2">
            {needed.map((row) => (
              <li key={row.key} className="flex items-start gap-2.5 text-sm leading-snug text-strong">
                <Mark state={row.state as MarkState} className="size-5" />
                <span className="min-w-0">{row.label}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <dl className="grid gap-0 divide-y divide-[rgb(33_26_53/.08)] text-sm dark:divide-white/10">
        {[
          ["Applied", now ? whenLabel(detail.appliedAt, now, timezone) : ""],
          ["Next", detail.nextAction?.what ?? "Nothing planned"],
          ["Lives in", detail.detailsRemoved ? null : detail.applicant?.location],
        ]
          .filter((row): row is [string, string] => Boolean(row[1]))
          .map(([label, value]) => (
            <div key={label} className="flex items-baseline justify-between gap-4 py-2.5">
              <dt className="shrink-0 text-muted-foreground">{label}</dt>
              <dd className="min-w-0 text-right font-medium text-strong">{value}</dd>
            </div>
          ))}
      </dl>
      <Link href={full} className={buttonClasses({ variant: "outline", size: "lg" })}>
        Open the full application
      </Link>
    </div>
  );
}
