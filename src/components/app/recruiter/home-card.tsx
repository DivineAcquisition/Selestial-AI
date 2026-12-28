"use client";

/**
 * Recruiter's card on Home and on Recruiter's own page (docs/recruiter/13-purchase-onboarding.md).
 *
 * Before the guided setup is finished it offers one way back into it ("Finish setting up Recruiter"); once it
 * is finished it keeps the setup checklist in view until every row is done, and while no applicant has come
 * in yet it shows the three things that bring the first ones: copy the application link, share a hiring
 * post, connect Gmail. Everything comes from recruiterOnboarding.state; nothing here decides what's ready.
 */
import { Copy, Megaphone } from "@phosphor-icons/react";
import { useQuery } from "convex/react";
import Link from "next/link";
import { useState } from "react";

import { IntegrationMark } from "@/components/app/integration-mark";
import { useCompany } from "@/components/app/company";
import { Button } from "@/components/ui/button";

import { api } from "../../../../convex/_generated/api";
import { Preparing, RecruiterChecklist } from "./onboarding";
import { copyText } from "@/lib/app/clipboard";

const card = "rounded-2xl border border-[#e7e3f5] bg-card p-5 dark:border-border sm:p-6 shadow-[0_24px_60px_-48px_rgba(81,38,199,0.5)]";

/** The hiring post the Owner can paste anywhere: plain words and the link, nothing invented. */
export function hiringPost(company: string, url: string): string {
  return `${company} is hiring. Apply in a few minutes here: ${url}`;
}

export function RecruiterHomeCard({ applicants }: { applicants?: number }) {
  const { companyId, name } = useCompany();
  const state = useQuery(api.recruiterOnboarding.state, { companyId });
  const [shared, setShared] = useState<"link" | "post" | "failed" | null>(null);
  if (state === undefined) return null;

  if (!state.exists || state.status !== "complete") {
    // Staff never get the Owner's questions; the Owner gets one way back in.
    if (!state.owner) return state.exists ? <div className={card}><p className="text-sm text-muted-foreground">Your company Owner is setting up Recruiter.</p></div> : null;
    if (!state.exists && !state.verified) return null;
    return (
      <section aria-labelledby="recruiter-finish" className={`${card} grid gap-3 bg-surface-canvas`}>
        <div className="grid gap-1">
          <h2 id="recruiter-finish" className="font-heading text-lg tracking-tight text-strong">
            Finish setting up Recruiter
          </h2>
          <p className="text-sm text-muted-foreground">A few short questions, then your application link and a free workforce agreement draft are ready. No AI credits are used.</p>
        </div>
        {state.exists ? <Preparing state={state} /> : null}
        <div>
          <Button variant="default" render={<Link href="/app/recruiter-start" />}>
            {state.exists ? "Continue setup" : "Start setup"}
          </Button>
        </div>
      </section>
    );
  }

  const { checklist } = state;
  const allDone = checklist.application.live && Boolean(checklist.agreement) && checklist.messages.ready && checklist.inbox.connected && checklist.decisions.length === 0;
  const empty = applicants === 0;
  const url = checklist.application.url;
  async function share(kind: "link" | "post") {
    if (!url) return;
    const text = kind === "link" ? url : hiringPost(name, url);
    if (kind === "post" && typeof navigator.share === "function") {
      try {
        await navigator.share({ text });
        setShared("post");
        return;
      } catch {
        // Cancelled or refused: fall back to copying.
      }
    }
    setShared((await copyText(text)) ? kind : "failed");
  }

  if (allDone && !empty) return null;
  return (
    <section aria-labelledby="recruiter-home" className={`${card} grid gap-4`}>
      <div className="grid gap-1">
        <h2 id="recruiter-home" className="font-heading text-lg tracking-tight text-strong">
          {empty ? "Bring in your first applicants" : "Recruiter setup"}
        </h2>
        <p className="text-sm text-muted-foreground">
          {empty ? "Recruiter is live. Share your application where people look for work; every applicant lands here." : "What's ready and what's left."}
        </p>
      </div>
      {empty && url ? (
        <div className="flex flex-wrap gap-2">
          <Button variant="default" size="sm" onClick={() => void share("link")}>
            <Copy aria-hidden />
            {shared === "link" ? "Link copied" : "Copy application link"}
          </Button>
          <Button variant="outline" size="sm" onClick={() => void share("post")}>
            <Megaphone aria-hidden />
            {shared === "post" ? "Post copied" : "Share a hiring post"}
          </Button>
          {checklist.inbox.connected || !state.owner ? null : (
            <Button variant="outline" size="sm" render={<Link href="/app/agents/recruiter/hiring-setup#inbox" />}>
              <IntegrationMark id="gmail" size="xs" />
              Connect Gmail
            </Button>
          )}
        </div>
      ) : null}
      {allDone ? null : <RecruiterChecklist state={state} compact />}
      <p aria-live="polite" className="sr-only">
        {shared === "link" ? "Application link copied." : shared === "post" ? "Hiring post ready to paste." : shared === "failed" ? "Your browser didn’t allow copying. Open the application from Recruiter and copy its link from there." : ""}
      </p>
    </section>
  );
}
