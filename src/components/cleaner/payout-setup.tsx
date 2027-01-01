"use client";

/** A contractor's own payout account: they give Stripe who they are and their bank, on Stripe's page. Selestial never sees either. */
import { useMutation } from "convex/react";
import { useEffect, useRef, useState } from "react";

import { CheckCircle2, ExternalLink } from "@/components/icons";
import { useStableQuery } from "@/lib/app/stable-query";

import { api } from "../../../convex/_generated/api";
import { Action, Card, Problem, problemWords } from "./shell";
import { useMinute } from "./time";

export function PayoutSetup({ token, company }: { token: string; company: string }) {
  const now = useMinute();
  const setup = useStableQuery(api.connectPay.payoutSetup, now ? { token, asOf: now } : "skip");
  const start = useMutation(api.connectPay.startPayoutSetup);
  const check = useMutation(api.connectPay.checkPayoutSetup);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const started = setup?.started === true;
  const asked = useRef(false);
  useEffect(() => {
    // They may have just come back from Stripe's page: ask it where they stand, now and whenever this page is looked at again.
    if (!started) return;
    const ask = () => void check({ token }).catch(() => { /* Asked again whenever this page is looked at; what it last knew stays on screen. */ });
    if (!asked.current) { asked.current = true; ask(); }
    window.addEventListener("focus", ask);
    return () => window.removeEventListener("focus", ask);
  }, [started, check, token]);
  if (!setup) return null;
  const open = () => {
    setBusy(true);
    setProblem(null);
    start({ token }).catch((error) => setProblem(problemWords(error))).finally(() => setBusy(false));
  };
  if (setup.ready) {
    return (
      <Card title="Paid to your bank">
        <p className="flex items-start gap-2 text-sm"><CheckCircle2 aria-hidden className="mt-0.5 size-4 shrink-0 text-brand-300" /> <span>{company} can pay you to your bank ending {setup.last4}.</span></p>
        {setup.url ? <Continue url={setup.url} /> : <Action kind="secondary" busy={busy} onPress={open}>Change my bank</Action>}
        <Problem message={problem} />
      </Card>
    );
  }
  return (
    <Card title="Get paid to your bank">
      <p className="text-sm text-muted-foreground">
        {setup.refused
          ? `Stripe can't set up payouts for you. Ask ${company} to pay you another way.`
          : setup.started
            ? "You've started. Finish what Stripe asks for, then come back here."
            : `Set up your own payout account with Stripe, the company that moves the money. They ask who you are, your bank and your tax details. ${company} and Selestial never see your bank login or account number.`}
      </p>
      {setup.sandbox ? <p className="text-xs text-muted-foreground">Test mode: use made-up details. No real money moves.</p> : null}
      {setup.refused ? null : setup.url ? <Continue url={setup.url} /> : <Action busy={busy} onPress={open}>{setup.started ? "Carry on with Stripe" : "Set up my bank"}</Action>}
      <Problem message={problem} />
    </Card>
  );
}

const Continue = ({ url }: { url: string }) => (
  <a href={url} target="_blank" rel="noreferrer" className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-brand-500 px-4 text-base font-semibold text-white active:bg-brand-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500">
    Continue on Stripe <ExternalLink aria-hidden className="size-4" /> <span className="sr-only">(opens in a new tab)</span>
  </a>
);

export function PayoutsReturn({ again }: { again: boolean }) {
  return (
    <main className="mx-auto grid min-h-dvh w-full max-w-md content-center gap-4 px-4 py-10">
      <Card title={again ? "That page has expired" : "You can close this page"}>
        <p className="text-sm text-muted-foreground">{again ? "Go back to your Selestial link, open Pay, and press the button again for a new one." : "Go back to your Selestial link and open Pay. It shows whether Stripe has everything it needs."}</p>
      </Card>
    </main>
  );
}
