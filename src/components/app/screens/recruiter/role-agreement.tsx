"use client";

/**
 * A role's working agreement, signed ahead: the Owner reads the exact words, types their name once, and Recruiter prepares,
 * sends and countersigns each new worker's copy. Whatever path brought them, and never before they have signed.
 */
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useState } from "react";

import { DocumentView } from "@/components/app/agreements/document";
import { QuestionField, shown as shownAs } from "@/components/app/agreements/question";
import { useCompany } from "@/components/app/company";
import { Field, FormError, TextInput, useRun } from "@/components/app/form";
import { Panel } from "@/components/app/shell";
import { TriangleAlert } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";

const dayOf = (at: number, timezone: string) => new Intl.DateTimeFormat("en-US", { timeZone: timezone, month: "short", day: "numeric", year: "numeric" }).format(at);

export function RoleAgreement({ needId, timezone }: { needId: Id<"hiringNeeds">; timezone: string }) {
  const { companyId } = useCompany();
  const view = useQuery(api.hiringAgreement.forRole, { companyId, needId });
  const stop = useMutation(api.hiringAgreement.stop);
  const { busy, error, run } = useRun();
  const [writing, setWriting] = useState(false);
  const [reading, setReading] = useState(false);
  const [stopping, setStopping] = useState(false);
  if (!view) return <Skeleton className="h-28 rounded-2xl" />;
  const { standing } = view;
  if (!standing && (!view.available || !view.asked)) return null;
  return (
    <Panel title="Working agreement" action={standing ? <Badge size="sm" variant={standing.problem ? "warning" : "success"}>{standing.problem ? "Stopped" : "Signed ahead"}</Badge> : null}>
      <div className="grid gap-4 text-sm" data-testid="role-agreement">
        {standing ? (
          <>
            {standing.problem ? (
              <p role="alert" className="flex items-start gap-2 rounded-xl border border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15 p-3 text-strong">
                <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-brand-300" />
                <span>{standing.problem.words} Until {standing.problem.kind === "stale" ? "the Owner reads it and signs ahead again" : "that's settled"}, your office prepares and signs each agreement.</span>
              </p>
            ) : (
              <p>When someone accepts this role&apos;s offer, Recruiter prepares their copy, puts it on their onboarding page and, once they&apos;ve signed, adds {standing.signer}&apos;s signature for the company.</p>
            )}
            <p className="text-muted-foreground">{standing.title}. Signed ahead by {standing.signer} on {dayOf(standing.approvedAt, timezone)}, version {standing.version}.</p>
            {reading && standing.markdown ? <div className="max-h-96 overflow-y-auto rounded-xl border border-border bg-background p-4"><DocumentView markdown={standing.markdown} /></div> : null}
          </>
        ) : (
          <p>Your office prepares, sends and countersigns an agreement for each new worker. Read this role&apos;s agreement and sign it once, and Recruiter does that for you: only their name and start date are filled in, and your signature is added after theirs.</p>
        )}
        {writing ? <SignAhead needId={needId} consent={view.consent} earlier={standing?.terms ?? {}} onDone={() => setWriting(false)} /> : (
          <div className="flex flex-wrap items-center gap-2">
            {view.canApprove && view.available ? <Button size="sm" variant={standing && !standing.problem ? "outline" : "primary"} onClick={() => setWriting(true)}>{standing ? "Change or sign again" : "Read and sign ahead"}</Button> : null}
            {standing?.markdown ? <Button size="sm" variant="ghost" aria-expanded={reading} onClick={() => setReading(!reading)}>{reading ? "Hide the agreement" : "Read what was signed"}</Button> : null}
            {standing && view.canStop ? (
              stopping ? (
                <>
                  <span className="text-muted-foreground">Copies already sent stay with the people who have them. You sign those yourself.</span>
                  <Button size="sm" variant="outline" loading={busy} data-testid="stop-agreement" onClick={() => void run(async () => { await stop({ companyId, needId }); setStopping(false); })}>Stop signing ahead</Button>
                  <Button size="sm" variant="ghost" onClick={() => setStopping(false)}>Keep it</Button>
                </>
              ) : <Button size="sm" variant="ghost" onClick={() => setStopping(true)}>Stop…</Button>
            ) : null}
            {!view.canApprove && !standing ? <span className="text-muted-foreground">Only the Owner reads and signs it.</span> : null}
          </div>
        )}
        <FormError message={error} />
      </div>
    </Panel>
  );
}

function SignAhead({ needId, consent, earlier, onDone }: { needId: Id<"hiringNeeds">; consent: string; earlier: Record<string, string | number | boolean | string[]>; onDone: () => void }) {
  const { companyId } = useCompany();
  const approve = useMutation(api.hiringAgreement.approve);
  const { busy, error, run } = useRun();
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [name, setName] = useState("");
  const [agreed, setAgreed] = useState(false);
  // What was typed here, over what was signed before.
  const answers = { ...earlier, ...drafts };
  const view = useQuery(api.hiringAgreement.preview, { companyId, needId, answers });
  // The last answer stays on the page while the next one is worked out, so the fields never jump away while typing.
  const [kept, setKept] = useState(view);
  if (view && view !== kept) setKept(view);
  const shown = view ?? kept;
  if (!shown) return <Skeleton className="h-64 rounded-xl" />;
  const touch = (key: string, value: string) => { setDrafts({ ...drafts, [key]: value }); setAgreed(false); };
  return (
    <div className="grid gap-4 border-t border-border pt-4">
      {shown.fields.length ? (
        <div className="grid gap-3 sm:grid-cols-2">
          {shown.fields.map((field) => <QuestionField key={field.key} q={field} draft={drafts[field.key] ?? shownAs(field)} onChange={(value) => touch(field.key, value)} disabled={busy} />)}
        </div>
      ) : null}
      {shown.problems.length ? (
        <div role="alert" className="grid gap-1 rounded-xl border border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15 p-3">
          <p className="font-medium text-strong">Before you can sign it</p>
          <ul className="grid gap-1">{shown.problems.map((words) => <li key={words}>{words}</li>)}</ul>
        </div>
      ) : null}
      <div className="grid gap-2">
        <p className="font-medium text-strong">What each person gets</p>
        <p className="text-xs text-muted-foreground">
          {shown.text.kind === "company" ? <>Made from your template “{shown.text.title}”, version {shown.text.version}. {shown.text.reviewedBy ? `Reviewed by ${shown.text.reviewedBy}.` : "No legal review is recorded for it."}</> : <>Made from Selestial&apos;s starting text, which no lawyer has reviewed for you. To use your own, approve a template in <Link className="font-medium text-strong underline-offset-4 hover:underline" href="/app/agreements">Agreements</Link>.</>}
        </p>
        <div className="max-h-[28rem] overflow-y-auto rounded-xl border border-border bg-background p-4" tabIndex={0} aria-label="The agreement"><DocumentView markdown={shown.markdown} /></div>
      </div>
      {shown.warnings.length || shown.notes.length ? (
        <div className="grid gap-1.5 rounded-xl border border-border bg-muted/40 p-3 text-xs">
          <p className="font-medium text-strong">Ask your lawyer about</p>
          {shown.warnings.map((words) => <p key={words} className="text-warning-foreground">{words}</p>)}
          <ul className="grid gap-1 text-muted-foreground">{shown.notes.map((note) => <li key={note.title}><span className="text-strong">{note.title}:</span> {note.why}</li>)}</ul>
        </div>
      ) : null}
      <label className="flex items-start gap-2.5"><Checkbox checked={agreed} disabled={!shown.hash} onCheckedChange={(next) => setAgreed(next)} className="mt-0.5" data-testid="agree-ahead" /><span>{consent}</span></label>
      <Field label="Type your full name" hint={`You sign as yourself: ${shown.signer.name}, ${shown.signer.email}.`}><TextInput value={name} autoComplete="name" onChange={(event) => setName(event.target.value)} /></Field>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="primary" data-testid="sign-ahead" loading={busy} disabled={!view?.hash || !agreed || name.trim().length < 2} onClick={() => void run(async () => { await approve({ companyId, needId, answers, hash: view!.hash!, typedName: name, agreed }); onDone(); })}>Sign ahead for this role</Button>
        <Button size="sm" variant="ghost" onClick={onDone}>Cancel</Button>
      </div>
      <FormError message={error} />
    </div>
  );
}
