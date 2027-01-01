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

import { HowItWorks, PlaybookHeader, PlaybookWaiting } from "@/components/app/agentic/sections";
import { WorkflowTimeline } from "@/components/app/agentic/timeline";
import { Glass } from "@/components/app/agreements/look";
import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { Panel } from "@/components/app/shell";
import { ArrowRight, Check, ChevronRight, Lock, Mail, TriangleAlert } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { CheckboxRow } from "@/components/ui/selection";
import { useStableQuery } from "@/lib/app/stable-query";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import { outreachFlows } from "./flows";
import { Note, plural, type Onboarding } from "./shared";
import { argsOf, draftFrom, StrategyFields, type StrategyDraft } from "./strategy-form";

export function ProspectorOnboarding() {
  const { companyId } = useCompany();
  const onboarding = useStableQuery(api.prospector.onboarding, { companyId });
  if (!onboarding) {
    return <PlaybookWaiting agent="prospector" />;
  }
  return <Form onboarding={onboarding} />;
}

const how = <HowItWorks does={["Finds businesses in your service area that fit", "Finds who buys cleaning there and checks their address", "Writes from your own mailbox and answers simple questions"]} comesToYou={["The first email, before anything goes", "Every call and every visit", "Pricing, walkthroughs and closing, with Sales"]} />;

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
      <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
        <PlaybookHeader agent="prospector" />
        <Note tone="warning">{onboarding.workspace.reason}</Note>
        {how}
      </div>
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
      <div className="grid grid-cols-[minmax(0,1fr)] gap-5" data-agent-playbook="prospector">
        <PlaybookHeader agent="prospector" />
        {!isOwner ? <Note>Only the company&apos;s Owner can set up Prospector, because it writes to businesses in your name and spends credits. You can see what is planned here.</Note> : null}

        <WorkflowTimeline flows={outreachFlows(onboarding, draft)} />

        <h2 className="mt-2 font-heading text-xl font-semibold tracking-[-0.03em] text-strong">Who should it win for you?</h2>
        <StrategyFields onboarding={onboarding} draft={draft} onChange={change} readOnly={!isOwner} parts={["targets", "offer", "signature", "spend", "mode"]} />

        {isOwner && (!reviewing || !onboarding.sentence) ? (
          <Glass label="Read it back" trace className="grid gap-3 p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="min-w-0 flex-[1_1_16rem]">
                <p className="text-lg leading-snug font-semibold tracking-[-0.02em] text-balance text-strong">Nothing is researched or sent until you read it back and confirm.</p>
                <p className="mt-1 text-sm text-muted-foreground">Setting up Selestial doesn’t authorize outreach. Only confirming on this page does.</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button size="lg" variant="outline" disabled={busy} onClick={() => void run(saveDraft)}>
                  Save for later
                </Button>
                <Button size="lg" variant="primary" disabled={busy} onClick={() => void review()}>
                  Read it back <ArrowRight aria-hidden />
                </Button>
              </div>
            </div>
            <FormError message={error} />
          </Glass>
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

        {how}
      </div>
    </>
  );
}
