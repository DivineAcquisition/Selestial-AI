"use client";

/**
 * What comes after Recruiter's guided setup (guided-setup.tsx, docs/recruiter/13-purchase-onboarding.md): the screen that
 * says the application is live, the checklist on it and on Recruiter's home, and what staff see while the Owner sets up.
 * Everything shown comes from the server's state; nothing here decides what is paid for or ready.
 */
import { Check, CheckCircle, Copy, EnvelopeSimple, FileText, Link as LinkIcon } from "@phosphor-icons/react";
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useMemo, useState } from "react";

import { Signature, THREAD } from "@/components/art/threads";
import { AgentAvatar } from "@/components/app/agent";
import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { More } from "@/components/app/setup/frame";
import { StepHeading } from "@/components/app/setup/steps";
import { Button } from "@/components/ui/button";

import { api } from "../../../../convex/_generated/api";
import { AgentPlan } from "./agent-workspace";
import { copiedLabel, useCopy } from "@/lib/app/clipboard";

export type OnboardingState = NonNullable<ReturnType<typeof useQuery<typeof api.recruiterOnboarding.state>>>;
type Live = Extract<OnboardingState, { exists: true }>;

const card = "rounded-2xl border border-border bg-card p-5 shadow-(--panel-shadow) sm:p-7";

// ── Preparation status ──────────────────────────────────────────────────────────────────────────


/** What is being prepared in the background, as Recruiter's plan, with a retry for anything that stopped. */
export function Preparing({ state }: { state: Live }) {
  if (state.tasks.every((task) => task.state === "not_started")) return null;
  return <AgentPlan state={state} />;
}

// ── Completion and the persistent checklist ─────────────────────────────────────────────────────

/** The checklist on the completion screen and on Recruiter's home, from the real records. */
export function RecruiterChecklist({ state, compact = false }: { state: Live; compact?: boolean }) {
  const { checklist } = state;
  const { state: copyState, copy } = useCopy();
  const rows = useMemo(
    () => [
      {
        key: "application",
        done: checklist.application.live,
        title: checklist.application.live ? "Application live" : checklist.application.words,
        detail: checklist.application.url ?? "Publish it to get your link.",
        action: checklist.application.url ? { label: copiedLabel(copyState, "Copy link"), copy: checklist.application.url } : { label: "Finish setup", href: "/app/recruiter-start" },
        icon: LinkIcon,
      },
      {
        key: "agreement",
        done: Boolean(checklist.agreement),
        title: checklist.agreement ? "Agreement prepared" : "Agreement not prepared yet",
        detail: checklist.agreement ? `${checklist.agreement.words}. Nothing is signed or sent until you choose.` : "Prepared from your role.",
        action: checklist.agreement ? { label: "Review draft", href: `/app/agreements/${checklist.agreement.agreementId}` } : null,
        icon: FileText,
      },
      {
        key: "messages",
        done: checklist.messages.ready,
        title: checklist.messages.ready ? "Hiring messages prepared" : "Hiring messages not prepared yet",
        detail: checklist.messages.ready ? "Invitation, reminder and interview invite. Recruiter asks you before sending unless you chose otherwise." : checklist.messages.words,
        action: { label: "Preview", href: "/app/agents/recruiter/hiring-setup" },
        icon: EnvelopeSimple,
      },
      {
        key: "inbox",
        done: checklist.inbox.connected,
        title: checklist.inbox.connected ? "Gmail connected" : checklist.inbox.attention ? "Gmail needs reconnecting" : "Gmail not connected",
        detail: checklist.inbox.connected ? (checklist.inbox.address ?? "") : "Collect applicants who contact you by email.",
        action: checklist.inbox.connected || !state.owner ? null : { label: "Connect inbox", href: "/app/agents/recruiter/hiring-setup#inbox" },
        icon: EnvelopeSimple,
      },
      {
        key: "decisions",
        done: checklist.decisions.length === 0,
        title: checklist.decisions.length ? "Remaining decisions" : "No decisions waiting",
        detail: checklist.decisions.length ? checklist.decisions.join(" ") : "Everything setup asked is answered.",
        action: checklist.decisions.length && state.owner ? { label: "Finish setup", href: "/app/agents/recruiter/hiring-setup" } : null,
        icon: CheckCircle,
      },
    ],
    [checklist, copyState, state.owner],
  );
  return (
    <ul className={`grid ${compact ? "gap-2" : "gap-3"}`}>
      {rows.map((row) => {
        const Icon = row.icon;
        return (
          <li key={row.key} className="flex items-start gap-3 rounded-xl border border-border bg-card p-3 sm:p-4">
            <span aria-hidden className={`grid size-8 shrink-0 place-items-center rounded-full ${row.done ? "bg-brand-500 text-white" : "bg-muted text-muted-foreground"}`}>
              {row.done ? <Check weight="bold" className="size-4" /> : <Icon className="size-4" />}
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-strong">
                {row.title}
                <span className="sr-only">{row.done ? " (done)" : " (to do)"}</span>
              </p>
              <p className="break-words text-xs text-muted-foreground">{row.detail}</p>
            </div>
            {row.action ? (
              "copy" in row.action && row.action.copy ? (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    void copy(row.action && "copy" in row.action ? (row.action.copy ?? "") : "");
                  }}
                >
                  <Copy aria-hidden />
                  {row.action.label}
                </Button>
              ) : "href" in row.action && row.action.href ? (
                <Button variant="outline" size="sm" render={<Link href={row.action.href} />}>
                  {row.action.label}
                </Button>
              ) : null
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

export function Completed({ state }: { state: Live }) {
  const url = state.checklist.application.url;
  const live = state.checklist.application.live && Boolean(url);
  const { state: copyState, copied, copy } = useCopy();
  const left = state.checklist.decisions.length;
  return (
    <div className="grid gap-8">
      {/* Recruiter's line, whole, once the address really opens the published application (checked on the server). */}
      <div className="relative mx-auto w-full max-w-[19rem] pb-2 sm:max-w-[24rem]">
        <Signature agent="recruiter" drawn={live ? 1 : 0.6} className="w-full" />
        <span className="absolute bottom-0 left-1/2 inline-flex -translate-x-1/2 rounded-full bg-card" style={{ boxShadow: `0 0 0 3px ${THREAD.recruiter}` }}>
          <AgentAvatar agent="recruiter" size="md" />
        </span>
      </div>
      <StepHeading id="step-heading" eyebrow="Recruiter" title={live ? "Your application is live." : "Recruiter is set up."} lead={live ? "Share the link. Recruiter takes it from there." : "Your application isn’t open yet. Open it in Recruiter to get a link to share."} />
      {live && url ? (
        <div className="mx-auto grid w-full max-w-[36rem] gap-3">
          <p className="rounded-2xl border-2 border-brand-500/70 bg-card px-5 py-4 text-center text-base font-semibold break-all text-strong shadow-(--panel-shadow) sm:text-lg">{url.replace(/^https?:\/\//, "")}</p>
          <div className="grid gap-2 sm:grid-cols-2">
            <Button variant="primary" size="lg" className="min-h-12" onClick={() => void copy(url)}>
              <Copy aria-hidden />
              {copyState === "failed" ? "Couldn’t copy" : copied ? "Copied" : "Copy link"}
            </Button>
            <Button variant="outline" size="lg" className="min-h-12" render={<a href={url} target="_blank" rel="noopener noreferrer" />}>
              See it as an applicant
            </Button>
          </div>
          <span aria-live="polite" className="sr-only">{copied ? "Application link copied." : copyState === "failed" ? "The link couldn’t be copied. Select it and copy it yourself." : ""}</span>
        </div>
      ) : null}
      <div className="grid gap-3">
        <More title="What’s ready, and what’s left" note={left ? `${left} for you` : undefined}>
          <RecruiterChecklist state={state} />
          <Preparing state={state} />
          {state.checklist.application.formId ? (
            <Button variant="outline" className="min-h-11 justify-self-start" render={<Link href={`/app/agents/recruiter/forms/${state.checklist.application.formId}`} />}>
              Edit screening questions
            </Button>
          ) : null}
        </More>
        <SetupEmailStatus />
      </div>
      <div className="text-center">
        <Button variant={live ? "ghost" : "primary"} size="lg" className="min-h-12" render={<Link href="/app/agents/recruiter" />}>
          Open Recruiter
        </Button>
      </div>
    </div>
  );
}

/**
 * What happened to the setup email, from its own record: "Sent" means the email service accepted it, and only
 * "Delivered" means it arrived. The Owner can have it sent again to themselves, a few times, spaced out.
 */
function SetupEmailStatus() {
  const { companyId } = useCompany();
  const status = useQuery(api.recruiterOnboarding.emailStatus, { companyId });
  const resend = useMutation(api.recruiterOnboarding.resendEmail);
  const { busy, error, run } = useRun();
  const [asked, setAsked] = useState(false);
  if (!status) return null;
  const latest = status.emails.at(-1);
  return (
    <More title="Setup email" note={latest?.status === "failed" ? "Didn’t arrive" : latest?.status === "not_sent" ? "Not sent" : undefined}>
      {latest ? (
        <ul className="grid gap-1.5 text-sm">
          {status.emails.map((email, index) => (
            <li key={index} className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="text-strong">{email.kind === "document" ? "Document ready" : email.kind === "resend" ? "Sent again" : "Your recap"} to {email.to}</span>
              <span role="status" className={email.status === "failed" || email.status === "not_sent" ? "text-destructive-foreground" : "text-muted-foreground"}>{email.words}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">{status.planned ? "The recap email went to the Owner who started setup." : "The recap email goes once everything has finished preparing."}</p>
      )}
      {status.canResend ? (
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="outline" size="sm" loading={busy} disabled={Boolean(status.resendAfter) || asked} onClick={() => void run(async () => { await resend({ companyId }); setAsked(true); })}>
            Send it to me again
          </Button>
          {status.resendAfter ? <span className="text-xs text-muted-foreground">You can ask again after {new Date(status.resendAfter).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.</span> : null}
        </div>
      ) : null}
      <FormError message={error} />
    </More>
  );
}

/** What staff see while the Owner sets Recruiter up: the status, never the Owner's questions. */
export function StaffStatus({ state }: { state: Live }) {
  return (
    <div className={`${card} grid gap-3`}>
      <h2 className="font-heading text-xl tracking-tight text-strong">{state.status === "complete" ? "Recruiter is set up" : "Your company Owner is setting up Recruiter"}</h2>
      <p className="text-sm text-muted-foreground">{state.status === "complete" ? "Open Recruiter to see applicants." : "You'll be able to work with applicants as soon as the application is published."}</p>
      <Preparing state={state} />
      {state.status === "complete" ? (
        <div>
          <Button variant="default" render={<Link href="/app/agents/recruiter" />}>
            Open Recruiter
          </Button>
        </div>
      ) : null}
    </div>
  );
}

