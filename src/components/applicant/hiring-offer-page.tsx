"use client";

import { useMutation, useQuery } from "convex/react";
import { useState } from "react";

import { api } from "../../../convex/_generated/api";
import { Action, Card, Loading, Notice, Page, Problem, problemWords, Row } from "@/components/cleaner/shell";
import { Checkbox } from "@/components/ui/selection";
import { ONBOARDING_EMAIL_CONSENT } from "../../../convex/lib/recruiter/consentWords";

const CLOSED = {
  declined: { title: "You declined this offer", body: "Thank you for letting us know." },
  expired: { title: "This offer is no longer open", body: "Reply to the email that brought you here if you have questions." },
  closed: { title: "There is no open offer here", body: "Reply to the email that brought you here if you have questions." },
} as const;

/** The offer. Loading the page accepts nothing: accepting and declining are buttons, each behind a confirmation. */
export function HiringOfferPage({ token }: { token: string }) {
  const data = useQuery(api.applicantPages.hiringOffer, { token });
  const accept = useMutation(api.applicantPages.acceptOffer);
  const decline = useMutation(api.applicantPages.declineOffer);
  const [busy, setBusy] = useState<"accept" | "decline" | null>(null);
  const [confirm, setConfirm] = useState<"accept" | "decline" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [onboardingUrl, setOnboardingUrl] = useState<string | null>(null);
  const [onboardingEmailConsent, setOnboardingEmailConsent] = useState(false);

  if (data === undefined) return <Loading what="your offer" />;
  const terms = data.terms;
  if (data.state === "declined" || data.state === "expired" || data.state === "closed") {
    return (
      <Page company={data.company} title="Offer">
        <Notice tone="neutral" title={CLOSED[data.state].title} testId={`state-${data.state}`}>{CLOSED[data.state].body}</Notice>
      </Page>
    );
  }
  const act = async (kind: "accept" | "decline") => {
    setBusy(kind);
    setProblem(null);
    try {
      const result = await (kind === "accept" ? accept({ token, onboardingEmailConsent }) : decline({ token }));
      if (kind === "accept") setOnboardingUrl(result.onboardingUrl ?? null);
    } catch (error) {
      setProblem(problemWords(error));
    } finally {
      setBusy(null);
      setConfirm(null);
    }
  };

  return (
    <Page company={data.company} title={terms ? `Offer: ${terms.role}` : "Offer"}>
      {data.state === "accepted" ? (
        <Notice tone="good" title="You accepted this offer" testId="state-accepted">
          {onboardingUrl ? "Your onboarding is ready. Continue with your agreement, details and setup. Your progress is saved as you go." : `${data.company} will help you with your onboarding link. Check your email or contact the hiring team if you need it again.`} You are not scheduled for work until the team approves your readiness.
        </Notice>
      ) : (
        <p className="text-sm text-muted-foreground">{data.firstName ? `Hi ${data.firstName}. ` : ""}Here is {data.company}&apos;s offer. Read it, then accept or decline below.</p>
      )}
      {data.state === "accepted" && onboardingUrl ? (
        <a href={onboardingUrl} referrerPolicy="no-referrer" className="inline-flex min-h-11 items-center justify-center rounded-xl bg-primary px-5 py-3 text-sm font-semibold text-primary-foreground" data-testid="continue-onboarding">
          Continue onboarding
        </a>
      ) : null}
      {terms ? (
        <Card title="The terms">
          <Row label="Role">{terms.role}</Row>
          <Row label="Type of work">{terms.workerType}</Row>
          <Row label="Pay"><span data-testid="pay">{terms.pay}</span></Row>
          {terms.startConditions ? <Row label="Start">{terms.startConditions}</Row> : null}
          {terms.expectations ? <Row label="Expectations">{terms.expectations}</Row> : null}
          <p className="text-xs text-muted-foreground">This offer is not the agreement and does not promise a particular amount of work. The agreement and onboarding come next.</p>
        </Card>
      ) : null}
      <Problem message={problem} />
      {data.state === "open" ? (
        confirm ? (
          <div className="flex flex-col gap-2 rounded-2xl border border-border p-4">
            <p className="text-sm font-medium">{confirm === "accept" ? "Accept this offer?" : "Decline this offer?"}</p>
            {confirm === "accept" ? (
              <label className="flex items-start gap-3 py-2 text-sm text-muted-foreground">
                <Checkbox checked={onboardingEmailConsent} onCheckedChange={setOnboardingEmailConsent} disabled={busy !== null} />
                <span>{ONBOARDING_EMAIL_CONSENT}</span>
              </label>
            ) : null}
            <div className="flex gap-2">
              <Action kind="secondary" disabled={busy !== null} onPress={() => setConfirm(null)}>Go back</Action>
              <Action kind={confirm === "accept" ? "primary" : "danger"} busy={busy === confirm} disabled={busy !== null} onPress={() => void act(confirm)} testId={`confirm-${confirm}`}>
                {confirm === "accept" ? "Yes, accept" : "Yes, decline"}
              </Action>
            </div>
          </div>
        ) : (
          <div className="flex gap-2">
            <Action kind="secondary" onPress={() => setConfirm("decline")} testId="decline">Decline</Action>
            <Action onPress={() => setConfirm("accept")} testId="accept">Accept offer</Action>
          </div>
        )
      ) : null}
    </Page>
  );
}
