"use client";

/**
 * The bank's approval step for the $1 card check of a new Recruiter start (docs/recruiter/14-activation-repairs.md).
 * Stripe.js opens the bank's window; afterwards the server asks Stripe what the bank decided. What the browser
 * reports is never taken as approval: Recruiter starts only once Stripe says the authorization was approved, and
 * the authorization is released either way.
 */
import { useMutation, useQuery } from "convex/react";
import { useEffect, useRef, useState } from "react";

import { useCompany } from "@/components/app/company";
import { useRun } from "@/components/app/form";
import { Button } from "@/components/ui/button";
import { platformStripe } from "@/components/app/billing/pay-invoice";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";

export function CardCheckApproval({ intentId }: { intentId: Id<"billingIntents"> }) {
  const { companyId } = useCompany();
  const step = useQuery(api.billingCardCheck.authentication, { companyId, intentId });
  const authenticated = useMutation(api.billingCardCheck.authenticated);
  const { busy, error, run } = useRun();
  const [problem, setProblem] = useState<string | null>(null);
  const [opened, setOpened] = useState(false);
  const handled = useRef<string | null>(null);

  const approve = async () => {
    if (!step) return;
    setProblem(null);
    const stripe = await platformStripe(step.publishableKey);
    if (!stripe) {
      setProblem("Your bank's window couldn't load. Nothing was charged. Try again in a moment.");
      return;
    }
    setOpened(true);
    await stripe.handleNextAction({ clientSecret: step.clientSecret });
    // Whatever the window says, the server asks Stripe what the bank decided.
    await authenticated({ companyId, intentId });
  };

  // Opened once by itself, right after the Owner confirmed; the button stays for a blocked or closed window.
  useEffect(() => {
    if (!step || handled.current === step.clientSecret) return;
    handled.current = step.clientSecret;
    void run(approve);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step?.clientSecret]);

  if (step === undefined) return <p role="status" className="mt-1 text-sm text-muted-foreground">Opening your bank&apos;s approval…</p>;
  if (step === null) return <p role="status" className="mt-1 text-sm text-muted-foreground">Checking your card…</p>;
  return (
    <div role="status" aria-live="polite" className="mt-2 grid gap-2 rounded-xl border border-brand-500/30 bg-brand-500/[0.05] px-3 py-3 text-sm">
      <p className="font-medium text-strong">Your bank wants you to approve the $1 card check</p>
      <p className="text-muted-foreground">It&apos;s a temporary authorization, never charged, and we request its release right away. Recruiter starts once your bank approves it.{step.expiresAt ? ` If you don’t approve it by ${new Date(step.expiresAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}, nothing starts and the authorization is released.` : " If you don’t approve it, nothing starts and the authorization is released."}</p>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="primary" loading={busy} onClick={() => void run(approve)}>
          {opened ? "Open your bank's approval again" : "Approve with your bank"}
        </Button>
      </div>
      {problem || error ? <p role="alert" className="text-xs text-destructive-foreground">{problem ?? error}</p> : null}
    </div>
  );
}
