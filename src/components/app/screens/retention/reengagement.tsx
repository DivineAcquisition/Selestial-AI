"use client";

/**
 * Re-engagement: former customers who could be asked back, one at a time. Each shows why they are
 * listed, their service history, what they said when they left, whether they may be contacted, and
 * whether anything is unresolved. Nothing goes to a list, and nobody is here because time passed.
 */
import { useMutation } from "convex/react";
import { useState } from "react";

import { canManage, useCompany } from "@/components/app/company";
import { Field, FormError, TextArea, TextInput, useRun } from "@/components/app/form";
import { useNow } from "@/components/app/use-now";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { whenLabel } from "@/lib/app/format";
import { useStableQuery } from "@/lib/app/stable-query";
import { cn } from "@/lib/utils";

import { api } from "../../../../../convex/_generated/api";
import type { FunctionReturnType } from "convex/server";
import { CaseDrawer } from "./drawer";
import { CaseRow, ClientRow, NoneYet, Part, Rows, SmallHeadline } from "./rows";
import { plural, useCaseParam } from "./shared";

type Candidate = FunctionReturnType<typeof api.retentionAgent.reengagement>["candidates"][number];

function Offer({ candidate, onCase }: { candidate: Candidate; onCase: (id: string) => void }) {
  const { companyId } = useCompany();
  const prepare = useMutation(api.retentionAgent.prepareReturnOffer);
  const { busy, error, run } = useRun();
  const [body, setBody] = useState("");
  const [reason, setReason] = useState("");
  const [refused, setRefused] = useState<string | null>(null);
  return (
    <form
      className="grid gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        void run(async () => {
          const result = await prepare({ companyId, customerId: candidate.customerId, body, reason });
          if (!result.ok) return setRefused(result.words);
          onCase(result.caseId);
        });
      }}
    >
      <Field label={`Message to ${candidate.name}`} hint="A reason to come back that answers why they left. Offers follow your approved pricing, so it names no price or discount.">
        <TextArea rows={3} value={body} onChange={(event) => setBody(event.target.value)} />
      </Field>
      <Field label="Why this customer, why now">
        <TextInput value={reason} onChange={(event) => setReason(event.target.value)} />
      </Field>
      {refused ? <p className="text-sm font-medium text-warning-foreground" role="alert">{refused}</p> : null}
      <FormError message={error} />
      <div className="flex flex-wrap items-center gap-2.5">
        <Button type="submit" size="sm" variant="primary" loading={busy} disabled={body.trim().length < 20}>
          Prepare the offer
        </Button>
        <span className="text-[13px] text-muted-foreground">Nothing is sent until it is approved.</span>
      </div>
    </form>
  );
}

function FormerClient({ candidate, now, timezone, onCase }: { candidate: Candidate; now: number; timezone: string; onCase: (id: string) => void }) {
  const { role } = useCompany();
  const [writing, setWriting] = useState(false);
  const may = candidate.eligible && canManage(role) && !candidate.caseId;
  return (
    <>
      <ClientRow
        name={candidate.name}
        segment={candidate.segment}
        line={candidate.statedReason ? `Left: “${candidate.statedReason.words}”` : "Why they left is not on record"}
        meta={candidate.eligible ? "May be asked" : "Not now"}
        openLabel={`${candidate.name}: what is on record`}
        actions={
          candidate.caseId ? (
            <Button size="xs" className="h-8" variant="secondary" onClick={() => onCase(candidate.caseId!)}>
              Open the offer
            </Button>
          ) : may ? (
            <Button size="xs" className="h-8" variant={writing ? "outline" : "secondary"} aria-expanded={writing} onClick={() => setWriting((value) => !value)}>
              {writing ? "Not now" : "Write to them"}
            </Button>
          ) : null
        }
      >
        <dl className="grid gap-x-3 gap-y-1 text-[13px] leading-snug @2xl/main:grid-cols-[8rem_minmax(0,1fr)] [&_dt]:text-muted-foreground [&_dd]:text-strong">
          <dt>History</dt>
          <dd>
            {plural(candidate.completedVisits, "completed visit")}
            {candidate.lastServiceAt ? `, last ${whenLabel(candidate.lastServiceAt, now, timezone)}` : ""}
            {candidate.lastService ? ` (${candidate.lastService})` : ""} · {candidate.segmentWords}
          </dd>
          <dt>Why they left</dt>
          <dd>{candidate.statedReason ? candidate.statedReason.source : "Do not assume a reason."}</dd>
          <dt>Listed because</dt>
          <dd>{candidate.basis}</dd>
          <dt>Contact</dt>
          <dd className={cn(!candidate.contact.ok && "text-warning-foreground!")}>{candidate.contact.words}</dd>
        </dl>
        {candidate.eligible ? <p className="text-[13px] leading-snug text-muted-foreground">{candidate.why}</p> : null}
      </ClientRow>
      {writing && may ? (
        <li className="bg-brand-subtle px-3.5 py-3">
          <Offer candidate={candidate} onCase={onCase} />
        </li>
      ) : null}
      {candidate.eligible ? null : <li className="px-3.5 py-1.5 text-[13px] text-muted-foreground @2xl/main:pl-14.5">{candidate.why}</li>}
    </>
  );
}

export function RetentionReengagementScreen() {
  const { companyId, timezone } = useCompany();
  const now = useNow();
  const { openId, open, close } = useCaseParam();
  const data = useStableQuery(api.retentionAgent.reengagement, now ? { companyId, asOf: now } : "skip");
  const offers = useStableQuery(api.retentionAgent.cases, now ? { companyId, asOf: now, view: "reactivation" } : "skip");
  const eligible = (data?.candidates ?? []).filter((candidate) => candidate.eligible).length;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <SmallHeadline page="/app/agents/retention/re-engagement" title={!data ? "Reading the records." : eligible ? `${plural(eligible, "former client")} you could ask back.` : "Nobody to ask back right now."} />
      {offers?.length ? (
        <Part title="Offers under way" count={offers.length}>
          <Rows>
            {offers.map((card) => (
              <CaseRow key={card.caseId} card={card} now={now} timezone={timezone} onOpen={open} status />
            ))}
          </Rows>
        </Part>
      ) : null}
      <Part title="Former clients" count={data?.candidates.length} note={data?.rule}>
        {!data ? (
          <Skeleton className="h-28 rounded-xl" />
        ) : data.candidates.length ? (
          <Rows>
            {data.candidates.map((candidate) => (
              <FormerClient key={candidate.customerId} candidate={candidate} now={now} timezone={timezone} onCase={open} />
            ))}
          </Rows>
        ) : (
          <NoneYet title="No former customer is on record" detail="A customer is listed when a person marks the relationship as former, or when their recurring service ended and nothing is booked. A completed one-time job is not a customer who left, and nobody is listed for being quiet." />
        )}
      </Part>
      <CaseDrawer id={openId} onClose={close} />
    </div>
  );
}
