"use client";

/** What publishing means, in full, before anyone publishes: who it can reach, how often, what it needs and what changes. */
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { FormError, TextInput, useRun } from "@/components/app/form";
import { AlertTriangle, CheckCircle2, CircleDot } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Sheet, SheetHeader, SheetPanel, SheetPopup, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { ChangeList } from "./changes";

export function ReviewSheet({
  workflowId,
  version,
  open,
  onOpenChange,
  mayPublish,
  mayTest,
  testing,
  onTest,
  onStep,
  onPublished,
}: {
  workflowId: Id<"customWorkflows">;
  /** The draft on this screen. Null while it is still saving. */
  version: number | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mayPublish: boolean;
  mayTest: boolean;
  testing: boolean;
  onTest: () => void;
  onStep: (id: string) => void;
  onPublished: (revision: number) => void;
}) {
  const { companyId } = useCompany();
  const review = useQuery(api.workflowStudio.review, open ? { companyId, workflowId } : "skip");
  const publish = useMutation(api.workflowStudio.publish);
  const [note, setNote] = useState("");
  const { busy, error, run, setError } = useRun();
  const same = review && version !== null && review.version === version;
  const go = () =>
    run(async () => {
      if (!review) return;
      const answer = await publish({ companyId, workflowId, version: review.version, ...(note.trim() ? { note } : {}) });
      if (!answer.ok) return setError(answer.words);
      setNote("");
      onPublished(answer.revision);
      onOpenChange(false);
    });
  const about = review?.publication;
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetPopup side="right" className="max-w-xl" data-testid="review-sheet">
        <SheetHeader>
          <SheetTitle>Review before publishing</SheetTitle>
          <p className="text-sm text-muted-foreground">{review ? (review.firstPublish ? "The first version of this workflow." : "What this version changes, and what it can do.") : "Reading the draft…"}</p>
        </SheetHeader>
        <SheetPanel className="grid content-start gap-6">
          {!review ? (
            <div className="grid gap-3" aria-busy="true">
              <Skeleton className="h-20 rounded-xl" />
              <Skeleton className="h-40 rounded-xl" />
            </div>
          ) : (
            <>
              <ul className="grid gap-2" aria-label="Before it can go live">
                <Check ok={!review.problems.some((row) => row.level === "error")} words={review.problems.some((row) => row.level === "error") ? "Something is unfinished" : "Every step is complete"}>
                  {review.problems.map((row) => (
                    <li key={row.words} className={row.level === "error" ? "text-destructive-foreground" : "text-muted-foreground"}>
                      {row.words}{" "}
                      {row.stepId ? (
                        <button type="button" className="cursor-pointer font-medium text-brand-300 underline-offset-2 hover:underline" onClick={() => onStep(row.stepId!)}>
                          Go to the step
                        </button>
                      ) : null}
                    </li>
                  ))}
                </Check>
                <Check ok={Boolean(review.test?.passed)} words={review.test ? (review.test.passed ? "This version passed its test" : "The test found something to fix") : "This version hasn’t been tested"}>
                  {!review.test?.passed && mayTest ? (
                    <li>
                      <Button size="xs" variant="outline" loading={testing} onClick={onTest}>
                        {review.test ? "Look at the test" : "Test it now"}
                      </Button>
                    </li>
                  ) : null}
                </Check>
                {review.prerequisites.length ? (
                  <Check ok={!review.prerequisites.some((row) => row.blocks)} words={review.prerequisites.some((row) => row.blocks) ? "Something it needs isn’t set up" : "It needs you for some of it"}>
                    {review.prerequisites.map((row) => (
                      <li key={row.words}>
                        {row.words}{" "}
                        {row.href ? (
                          <Link href={row.href} className="font-medium text-brand-300 underline-offset-2 hover:underline">
                            See to it
                          </Link>
                        ) : null}
                      </li>
                    ))}
                  </Check>
                ) : (
                  <Check ok words="Everything it needs is set up" />
                )}
                <Check ok={!review.overlaps.some((row) => row.blocks)} words={review.overlaps.length ? (review.overlaps.some((row) => row.blocks) ? "Another workflow already does this" : "It overlaps with something you have") : "Nothing else does this work"}>
                  {review.overlaps.map((row) => (
                    <li key={row.words}>{row.words}</li>
                  ))}
                </Check>
              </ul>
              {about ? (
                <section className="grid gap-2" aria-label="What it can do">
                  <h3 className="text-sm font-semibold text-strong">What it can do</h3>
                  <dl className="grid gap-px overflow-hidden rounded-xl border border-border bg-border text-sm">
                    <Fact label="Starts" lines={[about.starts]} />
                    <Fact label="Can contact" lines={about.contacts.map((who) => who.charAt(0).toUpperCase() + who.slice(1))} none="Nobody outside your company" />
                    <Fact label="At most" lines={about.mostMessages ? [`${about.mostMessages} ${about.mostMessages === 1 ? "message" : "messages"} from its own steps to one record`, about.hours] : ["No messages from its own steps"]} />
                    <Fact label="Asks you" lines={about.approvals} none="Only when an agent’s own permissions say to" />
                    <Fact label="Stops when" lines={about.stops} none="Its last step is done" />
                    <Fact label="Takes over from" lines={about.replaces} none="Nothing Selestial does today" />
                    <Fact label="Uses" lines={[...about.usage, ...(review.aiCredits?.each ? [`Up to ${review.aiCredits.steps * review.aiCredits.each} AI credits for one record`] : [])]} none="No messages or AI credits" />
                    <Fact label="Who is in it" lines={[review.firstPublish ? "New records from the moment you publish. Nobody from before is added." : review.inside ? `${review.inside} inside now finish on the version they started. New ones get this one.` : "New records get this version."]} />
                  </dl>
                </section>
              ) : null}
              {!review.firstPublish ? (
                <section className="grid gap-2" aria-label="What changes">
                  <h3 className="text-sm font-semibold text-strong">What changes from the live version</h3>
                  <ChangeList changes={review.changes} />
                </section>
              ) : null}
              <div className="sticky bottom-0 -mx-6 -mb-6 grid gap-3 border-t border-border bg-card px-6 py-4">
                {mayPublish && review.ready ? <TextInput aria-label="A note for the history" value={note} maxLength={300} placeholder="A note for the history (optional)" onChange={(event) => setNote(event.target.value)} /> : null}
                <FormError message={error} />
                <div className="flex flex-wrap items-center gap-3">
                  <Button variant="primary" loading={busy} disabled={!mayPublish || !review.ready || !same} onClick={() => void go()}>
                    {review.firstPublish ? "Publish and turn on" : "Publish this version"}
                  </Button>
                  <p className="min-w-0 flex-1 text-xs text-muted-foreground" role="status">
                    {!mayPublish ? "You can prepare this. Someone your Owner allows has to publish it." : !same ? "Saving your latest change…" : (review.next ?? "It starts for new records as soon as you publish.")}
                  </p>
                </div>
              </div>
            </>
          )}
        </SheetPanel>
      </SheetPopup>
    </Sheet>
  );
}

function Check({ ok, words, children }: { ok: boolean; words: string; children?: React.ReactNode }) {
  return (
    <li className={cn("flex gap-2.5 rounded-xl border px-3 py-2.5 text-sm", ok ? "border-border bg-card" : "border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15")}>
      {ok ? <CheckCircle2 aria-hidden className="mt-0.5 size-4 shrink-0 text-brand-300" /> : words.startsWith("This version hasn") ? <CircleDot aria-hidden className="mt-0.5 size-4 shrink-0" /> : <AlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0" />}
      <div className="grid min-w-0 gap-1">
        <p className="font-medium text-strong">
          <span className="sr-only">{ok ? "Done: " : "To do: "}</span>
          {words}
        </p>
        <ul className="grid gap-1 text-xs text-strong empty:hidden">{children}</ul>
      </div>
    </li>
  );
}

function Fact({ label, lines, none }: { label: string; lines: readonly string[]; none?: string }) {
  return (
    <div className="grid gap-0.5 bg-card px-3 py-2 sm:grid-cols-[7.5rem_minmax(0,1fr)] sm:gap-3">
      <dt className="text-xs text-muted-foreground sm:pt-0.5">{label}</dt>
      <dd className="grid gap-0.5 break-words text-strong">{lines.length ? lines.map((line) => <span key={line}>{line}</span>) : <span className="text-muted-foreground">{none}</span>}</dd>
    </div>
  );
}
