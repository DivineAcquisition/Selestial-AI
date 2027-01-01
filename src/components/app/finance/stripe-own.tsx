"use client";

/**
 * Finance › Payments setup: signing in with the Stripe account the company already has (docs/finance/stripe-sign-in.md), so one
 * account takes customers' payments and can pay contractors. It happens on Stripe's site. Coming back, the Owner sees which
 * business Stripe answered for, and what changes for customers, before anything is connected.
 */
import { useMutation, useQuery } from "convex/react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { Modal } from "@/components/app/modal";
import { ExternalLink } from "@/components/icons";
import { Button } from "@/components/ui/button";

import { api } from "../../../../convex/_generated/api";
import { Notice } from "./kit";

/** Opens Stripe's sign-in. The button stays busy until Stripe's page takes over. */
export function OwnStripeButton({ label, solid }: { label: string; solid?: boolean }) {
  const { companyId } = useCompany();
  const start = useMutation(api.stripeSignIn.start);
  const { busy, error, run } = useRun();
  const open = () =>
    run(async () => {
      const { url } = await start({ companyId, returnTo: window.location.origin });
      window.location.assign(url);
      await new Promise(() => undefined);
    });
  return (
    <div className="grid gap-2">
      <Button variant={solid ? "default" : "outline"} loading={busy} onClick={open}>
        <ExternalLink aria-hidden /> {label}
      </Button>
      <FormError message={error} />
    </div>
  );
}

const BACK: Record<string, { tone: "info" | "warning"; title: string; body: string }> = {
  declined: { tone: "info", title: "Stripe wasn’t connected", body: "You chose not to allow Selestial in Stripe. Nothing changed." },
  expired: { tone: "warning", title: "That sign-in expired", body: "Start again. Nothing was connected." },
  failed: { tone: "warning", title: "Stripe didn’t finish connecting", body: "Nothing was connected. Try again." },
};

/** What the Owner comes back from Stripe to: a word on why nothing happened, or the business to confirm. */
export function OwnStripeReturn() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const back = params.get("own");
  const token = back === "confirm" ? params.get("s") : null;
  const clear = () => router.replace(pathname, { scroll: false });
  const said = back ? BACK[back] : undefined;
  return (
    <>
      {said ? <Notice tone={said.tone} title={said.title}>{said.body}</Notice> : null}
      <Modal open={token !== null} onClose={clear} title="Is this your business?" description="Nothing is connected until you say yes.">
        {token ? <ConfirmAccount token={token} onDone={clear} /> : null}
      </Modal>
    </>
  );
}

const REFUSED: Record<"expired" | "taken" | "country" | "selestial" | "paid_into" | "not_ready", { title: string; body: string }> = {
  expired: { title: "This sign-in expired", body: "Start again. Nothing was connected." },
  taken: { title: "Another company on Selestial uses this account", body: "Each company needs its own. Sign in with a different Stripe account." },
  country: { title: "This account isn’t in the United States", body: "Selestial works with US Stripe accounts for now." },
  selestial: { title: "This isn’t your company’s account", body: "Sign in with your company’s own Stripe account." },
  paid_into: { title: "Someone is paid into this account on Selestial", body: "Sign in with your company’s own Stripe account." },
  not_ready: { title: "This account can’t take payments yet", body: "Finish setting it up in Stripe, then connect it. Your current account stays connected." },
};
const people = (n: number) => (n === 1 ? "1 customer has a card" : `${n >= 100 ? "100 or more" : n} customers have a card`);

function ConfirmAccount({ token, onDone }: { token: string; onDone: () => void }) {
  const { companyId } = useCompany();
  const pending = useQuery(api.stripeSignIn.pendingSignIn, { companyId, token });
  const confirm = useMutation(api.stripeSignIn.confirm);
  const cancel = useMutation(api.stripeSignIn.cancel);
  const { busy, error, run } = useRun();
  const [result, setResult] = useState<"connected" | "same" | keyof typeof REFUSED | null>(null);
  const done = <div className="flex justify-end"><Button onClick={onDone}>Done</Button></div>;
  if (result === "connected" || result === "same") {
    return <div className="grid gap-4"><Notice tone="success" title="Stripe is connected">New customer payments go to this account.</Notice>{done}</div>;
  }
  if (result) return <div className="grid gap-4"><Notice tone="warning" title={REFUSED[result].title}>{REFUSED[result].body}</Notice>{done}</div>;
  if (pending === undefined) return <p data-loading className="text-sm text-muted-foreground">Reading what Stripe answered…</p>;
  if (pending === null) return <div className="grid gap-4"><Notice tone="warning" title="This sign-in isn’t waiting any more">Start again. Nothing was connected.</Notice>{done}</div>;
  const held = !pending.same && pending.held > 0;
  return (
    <div className="grid gap-4">
      <dl className="grid grid-cols-[7rem_1fr] gap-x-3 gap-y-2 rounded-xl border border-border bg-muted/30 p-3.5 text-sm">
        <dt className="text-muted-foreground">Business</dt>
        <dd className="font-medium break-words text-strong">{pending.businessName ?? "No name in Stripe"}</dd>
        <dt className="text-muted-foreground">Account ends in</dt>
        <dd className="text-strong tabular-nums">{pending.ending}{pending.testMode ? " (test payments only)" : ""}</dd>
      </dl>
      {pending.refused ? <Notice tone="warning" title={REFUSED[pending.refused].title}>{REFUSED[pending.refused].body}</Notice> : held ? (
        <Notice tone="warning" title="Finish the money on hold first">
          {pending.held === 1 ? "1 customer’s card has" : `${pending.held >= 100 ? "100 or more" : pending.held} customers’ cards have`} money on hold in your current account. Collect or release it, then change accounts.
        </Notice>
      ) : pending.same ? <p className="text-sm text-muted-foreground">This is the account you already use here. Nothing changes.</p> : (
        <ul className="grid list-disc gap-1.5 pl-5 text-sm text-strong">
          <li>New customer payments go to this account.</li>
          {pending.moving ? <li>Payments already made stay in {pending.moving.from}. You can still refund them here.</li> : null}
          {pending.moving?.savedCards ? <li>{people(pending.moving.savedCards)} saved in {pending.moving.from}. A saved card can’t move, so they pay by link until they save one again.</li> : null}
          {pending.cannotPay ? <li>This account wasn’t opened by your company itself, so Stripe won’t let it pay contractors. It can take customer payments.</li> : null}
        </ul>
      )}
      <FormError message={error} />
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="ghost" disabled={busy} onClick={() => run(async () => { await cancel({ companyId, token }); onDone(); })}>{pending.same ? "Close" : "Not this one"}</Button>
        {pending.same ? null : <Button variant="primary" loading={busy} disabled={pending.refused !== null || held} onClick={() => run(async () => setResult((await confirm({ companyId, token })).result))}>Yes, use this account</Button>}
      </div>
    </div>
  );
}
