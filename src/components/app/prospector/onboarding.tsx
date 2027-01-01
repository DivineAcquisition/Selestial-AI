"use client";

/**
 * Prospector's own onboarding (docs/prospector/02-architecture.md §Onboarding). The company's records fill in what
 * they can; the Owner chooses the industries, the mode, what may be offered and the monthly credit limit, reads the
 * strategy back as one sentence, and confirms. General Selestial onboarding never authorizes outreach: only this
 * confirmation does, and it starts one bounded research batch.
 */
import { useMutation } from "convex/react";
import Link from "next/link";
import { useState } from "react";

import { HowItWorks } from "@/components/app/agentic/sections";
import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { Headline, onViolet, onVioletQuiet, VioletPanel } from "@/components/app/one-answer";
import { PageHeader, Panel } from "@/components/app/shell";
import { ArrowRight, Check, ChevronRight, Lock, Mail, TriangleAlert } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { CheckboxRow } from "@/components/ui/selection";
import { useStableQuery } from "@/lib/app/stable-query";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import { Note, PROSPECTOR_LEAD, plural, type Onboarding } from "./shared";
import { argsOf, draftFrom, StrategyFields, type StrategyDraft } from "./strategy-form";

const PROGRESS = ["Finding businesses", "Checking service fit", "Identifying contacts", "Verifying email addresses", "Preparing outreach", "Sending eligible messages", "Watching for replies"];

export function ProspectorOnboarding() {
  const { companyId } = useCompany();
  const onboarding = useStableQuery(api.prospector.onboarding, { companyId });
  if (!onboarding) {
    return (
      <>
        <PageHeader title="Prospector" lead={PROSPECTOR_LEAD} />
        <div className="grid gap-5" aria-busy="true" aria-label="Loading Prospector">
          <Skeleton className="h-40 rounded-2xl" />
          <Skeleton className="h-96 rounded-2xl" />
        </div>
      </>
    );
  }
  return <Form onboarding={onboarding} />;
}

const DOES = ["Finds businesses in your service area that fit", "Finds who buys cleaning there and checks their address", "Writes from your own mailbox and answers simple questions"];
const YOURS = ["The first email, before anything goes", "Every call and every visit", "Pricing, walkthroughs and closing, with Sales"];

/** The page's one question, and what Prospector is behind a press. */
function Intro({ onboarding, title }: { onboarding: Onboarding; title: string }) {
  return (
    <>
      <Headline over="Prospector" title={title} actions={<Badge variant="outline">{onboarding.status === "draft" ? "Draft saved" : "Not started"}</Badge>} />
      <HowItWorks does={DOES} comesToYou={YOURS} more={<p className="text-muted-foreground">Setting up Selestial doesn&apos;t authorize outreach. Only confirming on this page does.</p>} />
    </>
  );
}

function Form({ onboarding }: { onboarding: Onboarding }) {
  const { companyId } = useCompany();
  const start = useMutation(api.prospector.start);
  const save = useMutation(api.prospector.saveDraft);
  const confirm = useMutation(api.prospector.confirm);
  const { busy, error, run } = useRun();
  const [draft, setDraft] = useState<StrategyDraft>(() => draftFrom(onboarding));
  const [reviewing, setReviewing] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const isOwner = onboarding.isOwner;

  if (!onboarding.workspace.ok) {
    return (
      <>
        <div className="grid gap-5">
          <Intro onboarding={onboarding} title="Who should it win for you?" />
          <Note tone="warning">{onboarding.workspace.reason}</Note>
        </div>
      </>
    );
  }

  const change = (next: StrategyDraft) => {
    setDraft(next);
    setReviewing(false);
    setAgreed(false);
  };
  const saveDraft = async () => {
    if (!onboarding.settings) await start({ companyId });
    await save({ companyId, ...argsOf(draft) });
  };
  const review = () =>
    run(async () => {
      await saveDraft();
      setReviewing(true);
    });
  const missing = onboarding.essentials.filter((item) => !item.ok);
  const ready = onboarding.essentials.filter((item) => item.ok);
  // Either mode: the Owner's one check is the first-email review (docs/prospector/01-decisions.md, decision 7).
  const level = "Act and notify me";

  return (
    <>
      <div className="grid gap-5">
        <Intro onboarding={onboarding} title="Who should it win for you?" />
        {!isOwner ? <Note>Only the company&apos;s Owner can set up Prospector, because it writes to businesses in your name and spends credits. You can see what is planned here.</Note> : null}

        <StrategyFields onboarding={onboarding} draft={draft} onChange={change} readOnly={!isOwner} parts={["targets", "offer", "signature", "spend", "mode"]} />

        {isOwner && (!reviewing || !onboarding.sentence) ? (
          <VioletPanel label="Read it back" className="p-5 sm:p-7">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <p className="min-w-0 flex-[1_1_16rem] text-xl leading-tight font-semibold tracking-[-0.025em] text-balance sm:text-2xl">Nothing is researched or sent until you read it back and confirm.</p>
              <div className="flex flex-wrap gap-2">
                <button type="button" disabled={busy} onClick={() => void run(saveDraft)} className={onVioletQuiet}>
                  Save for later
                </button>
                <button type="button" disabled={busy} onClick={() => void review()} className={onViolet}>
                  Read it back <ArrowRight className="size-4" aria-hidden />
                </button>
              </div>
            </div>
            <FormError message={error} />
          </VioletPanel>
        ) : null}

        {isOwner && reviewing && onboarding.sentence ? (
          <Panel title="Read it back and confirm">
            <div className="grid gap-4">
                <>
                  <blockquote className="text-lg leading-snug font-medium tracking-[-0.015em] text-strong">{onboarding.sentence}</blockquote>

                  <ul className="grid gap-2" aria-label="What Prospector needs">
                    {ready.length ? (
                      <li>
                        <details className="group/ready text-sm">
                          <summary className="flex cursor-pointer list-none items-center gap-2 rounded-lg text-foreground focus-visible:outline-2 focus-visible:outline-brand-500 [&::-webkit-details-marker]:hidden">
                            <Check className="size-4 shrink-0 text-success-foreground" aria-hidden /> {plural(ready.length, "thing")} ready
                            <ChevronRight className="size-4 text-muted-foreground transition-transform group-open/ready:rotate-90 motion-reduce:transition-none" aria-hidden />
                          </summary>
                          <ul className="mt-2 grid gap-1.5 pl-6 text-muted-foreground">
                            {ready.map((item) => (
                              <li key={item.key}>{item.words}</li>
                            ))}
                          </ul>
                        </details>
                      </li>
                    ) : null}
                    {missing.map((item) => (
                      <li key={item.key} className="flex items-start gap-2 text-sm">
                        <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning-foreground" aria-hidden />
                        <span className="min-w-0 text-strong">
                          {item.words}
                          {item.href ? (
                            <>
                              {" "}
                              <Link className="font-medium text-brand-300 hover:underline" href={item.href}>
                                Fix this
                              </Link>
                            </>
                          ) : null}
                        </span>
                      </li>
                    ))}
                    <li className="flex items-start gap-2 text-sm">
                      <Mail className={cn("mt-0.5 size-4 shrink-0", onboarding.outreachInbox?.working ? "text-success-foreground" : "text-muted-foreground")} aria-hidden />
                      <span className="min-w-0 text-foreground">
                        {onboarding.outreachInbox ? (
                          onboarding.outreachInbox.working ? (
                            <>Emails go from {onboarding.outreachInbox.address}, your own mailbox.</>
                          ) : (
                            <>Your outreach mailbox {onboarding.outreachInbox.address} needs reconnecting before anything is sent. Research goes ahead.</>
                          )
                        ) : (
                          <>
                            No outreach mailbox yet. Research and preparation go ahead; emails wait until you connect one, because Prospector never sends from a shared Selestial address.{" "}
                            <Link className="font-medium text-brand-300 hover:underline" href="/app/settings/connected-apps">
                              Connect a mailbox
                            </Link>
                          </>
                        )}
                      </span>
                    </li>
                  </ul>

                  <div className="grid gap-1 rounded-xl border border-border bg-background/60 px-4 py-3 text-sm">
                    <p className="font-medium text-strong">What you are agreeing to</p>
                    <p className="text-foreground">
                      First emails, follow-ups and answers to basic questions are set to <span className="font-medium text-strong">{level}</span> in Agent Controls.{" "}
                      Nothing is sent until you review Prospector&apos;s first email: approve it as written or edit it first. Once you approve it, the rest go within your limits and you&apos;re told what went. You can set any of them to Ask me first there at any time.
                    </p>
                    <p className="text-foreground">
                      Prospector may use up to <span className="font-medium text-strong">{plural(draft.limits.monthlyCreditCap, "Selestial Credit")}</span> a month, and starts with one batch of {plural(draft.limits.firstBatch, "business", "businesses")}.
                    </p>
                    <p className="text-muted-foreground">Pricing, walkthroughs, proposals and closing stay with Sales. Customers, open opportunities and your do-not-contact list are never approached.</p>
                  </div>

                  <CheckboxRow
                    bordered
                    checked={agreed}
                    onCheckedChange={setAgreed}
                    disabled={missing.length > 0}
                    title="I authorize Prospector to work as described above"
                    description="On behalf of the company, as its Owner. You can pause Prospector or its outreach at any time."
                  />
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    <Button variant="ghost" size="sm" onClick={() => setReviewing(false)}>
                      Keep editing
                    </Button>
                    <Button variant="primary" size="lg" loading={busy} disabled={!agreed || missing.length > 0} onClick={() => void run(() => confirm({ companyId, ...argsOf(draft), acknowledged: true }))}>
                      <Lock className="size-4" aria-hidden /> Confirm and start
                    </Button>
                  </div>
                </>
              <FormError message={error} />
            </div>
          </Panel>
        ) : null}

        <details className="group/after overflow-hidden rounded-[1.35rem] border border-border bg-card">
          <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 px-4 text-base font-semibold text-strong hover:bg-state-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500 sm:px-5 [&::-webkit-details-marker]:hidden">
            What happens after you confirm
            <ChevronRight className="size-4.5 shrink-0 text-muted-foreground transition-transform group-open/after:rotate-90 motion-reduce:transition-none" aria-hidden />
          </summary>
          <ol className="grid gap-1.5 px-4 pb-4 sm:px-5">
            {PROGRESS.map((step, index) => (
              <li key={step} className="flex items-center gap-3 text-sm text-muted-foreground">
                <span className="grid size-5 shrink-0 place-items-center rounded-full border border-border text-2xs tabular-nums">{index + 1}</span>
                {step}
              </li>
            ))}
          </ol>
        </details>
      </div>
    </>
  );
}
