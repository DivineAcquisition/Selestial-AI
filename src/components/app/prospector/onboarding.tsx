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

import { AgentAvatar, eyebrow } from "@/components/app/agent";
import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { PageHeader, Panel } from "@/components/app/shell";
import { ArrowRight, Check, Lock, Mail, TriangleAlert } from "@/components/icons";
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

function Intro({ onboarding, confirmable }: { onboarding: Onboarding; confirmable: boolean }) {
  return (
    <section className="relative overflow-hidden rounded-2xl border border-border bg-card">
      <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-28 bg-[radial-gradient(120%_140%_at_0%_0%,color-mix(in_oklab,var(--color-brand-500)_12%,transparent),transparent_70%)]" />
      <div className="relative flex items-start gap-3 p-4 sm:gap-4 sm:p-5">
        <AgentAvatar agent="prospector" size="md" />
        <div className="min-w-0 flex-1">
          <Badge variant="outline" size="sm">
            {onboarding.status === "draft" ? "Draft saved" : "Not started"}
          </Badge>
          <p className={cn(eyebrow, "mt-3")}>Turn available cleaning capacity into qualified commercial conversations</p>
          <p className="mt-1.5 text-sm leading-relaxed text-foreground">
            Prospector finds suitable businesses in your service area, works out who buys cleaning there, verifies their address, writes to them from your own mailbox and answers basic questions. Interested accounts go to Sales, which books the walkthrough, prices and closes.
          </p>
          <p className="mt-2 text-sm text-muted-foreground">{confirmable ? "Nothing is researched or sent until you confirm below." : "Nothing is researched or sent until the Owner confirms a plan."} Your general Selestial setup doesn&apos;t authorize outreach.</p>
        </div>
      </div>
    </section>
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
        <PageHeader title="Prospector" lead={PROSPECTOR_LEAD} />
        <div className="grid gap-5">
          <Intro onboarding={onboarding} confirmable={false} />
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
  // Either mode: the Owner's one check is the first-email review (docs/prospector/01-decisions.md, decision 7).
  const level = "Act and notify me";

  return (
    <>
      <PageHeader title="Prospector" lead={PROSPECTOR_LEAD} />
      <div className="grid gap-5">
        <Intro onboarding={onboarding} confirmable={isOwner} />
        {!isOwner ? (
          <Note>Only the company&apos;s Owner can set up Prospector, because it writes to businesses in your name and spends credits. You can see what is planned here.</Note>
        ) : null}

        <Panel title="Your strategy">
          <StrategyFields onboarding={onboarding} draft={draft} onChange={change} readOnly={!isOwner} />
        </Panel>

        {isOwner ? (
          <Panel title="Read it back and confirm">
            <div className="grid gap-4">
              {!reviewing || !onboarding.sentence ? (
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="text-sm text-muted-foreground">Save your answers to see the strategy in one sentence, what is still missing, and exactly what you are agreeing to.</p>
                  <div className="flex gap-2">
                    <Button variant="outline" size="sm" loading={busy} onClick={() => void run(saveDraft)}>
                      Save for later
                    </Button>
                    <Button size="sm" loading={busy} onClick={() => void review()}>
                      Review <ArrowRight className="size-4" aria-hidden />
                    </Button>
                  </div>
                </div>
              ) : (
                <>
                  <blockquote className="rounded-xl border border-brand-500/30 bg-brand-500/[0.05] px-4 py-3 text-sm leading-relaxed text-strong">{onboarding.sentence}</blockquote>

                  <ul className="grid gap-2" aria-label="What Prospector needs">
                    {onboarding.essentials.map((item) => (
                      <li key={item.key} className="flex items-start gap-2 text-sm">
                        {item.ok ? <Check className="mt-0.5 size-4 shrink-0 text-success-foreground" aria-hidden /> : <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning-foreground" aria-hidden />}
                        <span className={cn("min-w-0", item.ok ? "text-foreground" : "text-strong")}>
                          {item.words}
                          {!item.ok && item.href ? (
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
                            <Link className="font-medium text-brand-300 hover:underline" href="/app/settings/integrations">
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
                    <Button size="sm" loading={busy} disabled={!agreed || missing.length > 0} onClick={() => void run(() => confirm({ companyId, ...argsOf(draft), acknowledged: true }))}>
                      <Lock className="size-4" aria-hidden /> Confirm and start
                    </Button>
                  </div>
                </>
              )}
              <FormError message={error} />
            </div>
          </Panel>
        ) : null}

        <Panel title="What happens after you confirm" flush>
          <ol className="grid gap-1.5 p-4 sm:p-5">
            {PROGRESS.map((step, index) => (
              <li key={step} className="flex items-center gap-3 text-sm text-muted-foreground">
                <span className="grid size-5 shrink-0 place-items-center rounded-full border border-border text-[11px] tabular-nums">{index + 1}</span>
                {step}
              </li>
            ))}
          </ol>
          <p className="border-t border-border px-4 py-3 text-xs text-muted-foreground sm:px-5">Each step shows what it actually did, as it happens. Nothing is shown ahead of the work.</p>
        </Panel>
      </div>
    </>
  );
}
