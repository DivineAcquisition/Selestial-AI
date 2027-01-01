"use client";

/**
 * Finance › Team Pay › Bank transfers, where the company pays from its own Stripe account: the three things to do in Stripe,
 * the box for its restricted key, and afterwards what is in the balance. The key goes straight to the server, which seals it;
 * it is never shown again, here or anywhere. Nothing here moves money.
 */
import { useMutation } from "convex/react";
import { useState, type ReactNode } from "react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, TextInput, useRun } from "@/components/app/form";
import { Modal } from "@/components/app/modal";
import { FIGURE, IconTile, PAPER, TRACE } from "@/components/app/white-glass";
import { BankIcon, ExternalLink, RefreshCw, ShieldCheck } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { moment, usd } from "@/lib/app/finance";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { ConnectView } from "./connect-setup";

export const IN_STRIPE = { connect: "https://dashboard.stripe.com/connect", keys: "https://dashboard.stripe.com/apikeys", balance: "https://dashboard.stripe.com/balance" } as const;
/** Exactly what the key has to be able to do, named as Stripe names it. */
const PERMISSIONS = [{ name: "Accounts", need: "Write" }, { name: "Account Links", need: "Write" }, { name: "Transfers", need: "Write" }, { name: "Balance", need: "Read" }] as const;

export const StripeLink = ({ href, children, variant = "outline", size, className }: { href: string; children: ReactNode; variant?: "outline" | "primary"; size?: "xl" | "lg"; className?: string }) => (
  <Button variant={variant} size={size} className={className} render={<a href={href} target="_blank" rel="noreferrer" />}>{children} <ExternalLink aria-hidden /><span className="sr-only">(opens in a new tab)</span></Button>
);

/** The box for the key. It is emptied as soon as the server has it. */
function KeyForm({ label, onDone }: { label: string; onDone?: () => void }) {
  const { companyId } = useCompany();
  const save = useMutation(api.ownStripe.saveKey);
  const { busy, error, run } = useRun();
  const [key, setKey] = useState("");
  return (
    <form className="grid max-w-lg gap-2.5" onSubmit={(e) => { e.preventDefault(); void run(async () => { await save({ companyId, key: key.trim() }); setKey(""); onDone?.(); }); }}>
      <Field label="Restricted key" hint="It starts with rk_. Selestial locks it away and never shows it again."><TextInput type="password" name="stripe-restricted-key" autoComplete="off" spellCheck={false} value={key} onChange={(e) => setKey(e.target.value)} placeholder="rk_…" /></Field>
      <FormError message={error} />
      <Button type="submit" variant="primary" size="lg" className="w-full @2xl/main:w-fit" loading={busy} disabled={!key.trim()}>{label}</Button>
    </form>
  );
}

const Step = ({ n, title, children }: { n: number; title: string; children: ReactNode }) => (
  <li className="flex gap-3.5 border-t border-[#ece9f5] py-5 first:border-t-0 first:pt-0 last:pb-0 @2xl/main:gap-4.5 dark:border-white/10">
    <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-full bg-[#ece5ff] text-sm font-semibold text-[#4a20c8] dark:bg-brand-500/25 dark:text-brand-200">{n}</span>
    <div className="grid min-w-0 flex-1 gap-3"><p className="pt-1 text-base leading-snug font-semibold tracking-[-0.015em] text-strong">{title}</p>{children}</div>
  </li>
);
const Say = ({ children }: { children: ReactNode }) => <p className="text-sm leading-relaxed text-muted-foreground">{children}</p>;

/** Before there is a key: what to do in Stripe, in order, and where to paste it. */
export function OwnStripeSteps({ cards }: { /** The company's own account that customers already pay into, where there is one. */ cards: string | null }) {
  return (
    <section aria-label="Connect your Stripe account" className={cn(PAPER, TRACE, "p-5 @2xl/main:p-7")}>
      <ol className="grid">
        <Step n={1} title="Turn on Connect in your company’s Stripe">
          <Say>Press Get started. Choose that buyers purchase from you, sellers are paid individually, Stripe hosts their sign-up, and they use the Express Dashboard. Stripe can take up to 2 days to say yes.</Say>
          <StripeLink href={IN_STRIPE.connect} className="w-fit">Open Connect</StripeLink>
          {cards ? <Say><span className="font-medium text-strong">Use {cards}, the account your customers pay into.</span> Then one account does both.</Say> : <Say><span className="font-medium text-strong">Use an account your company opened itself.</span> Stripe doesn&apos;t let the one Selestial opened for your customers&apos; payments pay other people.</Say>}
        </Step>
        <Step n={2} title="Make a restricted key">
          <Say>Choose Create restricted key, name it Selestial, set these four, and leave the rest on None.</Say>
          <dl className="grid max-w-sm grid-cols-2 gap-x-6 gap-y-1.5 text-sm">{PERMISSIONS.map((p) => <div key={p.name} className="flex justify-between gap-3"><dt className="text-muted-foreground">{p.name}</dt><dd className="font-semibold text-strong">{p.need}</dd></div>)}</dl>
          <StripeLink href={IN_STRIPE.keys} className="w-fit">Open API keys</StripeLink>
        </Step>
        <Step n={3} title="Paste it here"><KeyForm label="Connect Stripe" /></Step>
      </ol>
    </section>
  );
}

/** Once there is a key: what is in the balance, or what Stripe still wants, and the ways to change it. */
export function OwnStripePanel({ data, wide }: { data: ConnectView; wide: boolean }) {
  const { companyId, timezone } = useCompany();
  const remove = useMutation(api.ownStripe.removeKey), check = useMutation(api.connectPay.checkBank);
  const { busy, error, run } = useRun();
  const [open, setOpen] = useState<"key" | "remove" | null>(null);
  const own = data.own!, { bank } = data;
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-4">
      {wide ? <IconTile icon={BankIcon} className="size-14 rounded-2xl [&_svg]:size-7" /> : null}
      <div className="min-w-0 flex-1 basis-56">
        <p className="text-sm text-muted-foreground">{bank.ok ? "Your Stripe balance" : "Your Stripe account"}</p>
        {bank.ok ? <p className={cn(FIGURE, "mt-1", wide ? "text-[2rem]" : "text-[1.7rem]")}>{own.availableCents === null ? "Not checked yet" : usd(own.availableCents)}</p> : <p className={cn("font-semibold tracking-[-0.035em] text-strong", wide ? "text-2xl" : "text-xl")}>{own.checking ? "Asking Stripe…" : bank.words}</p>}
        <p className="mt-1 text-[13px] leading-snug text-muted-foreground">{bank.ok ? `Ready to pay out. Key ending ${own.hint}${own.checkedAt ? `, checked ${moment(own.checkedAt, timezone, true)}` : ""}.` : bank.next}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2 max-sm:w-full max-sm:[&>*]:flex-1">
        {bank.ok ? <StripeLink href={IN_STRIPE.balance}>Add money</StripeLink> : own.checking ? null : (
          <>
            {bank.code === "connect_off" || bank.code === "connect_profile" ? <StripeLink href={IN_STRIPE.connect} variant="primary">Open Connect</StripeLink> : bank.code === "key_permissions" ? <StripeLink href={IN_STRIPE.keys} variant="primary">Open API keys</StripeLink> : null}
            <Button variant={bank.code === "own_unreachable" ? "primary" : "outline"} loading={busy} onClick={() => void run(() => check({ companyId }))}><RefreshCw aria-hidden /> Check again</Button>
          </>
        )}
        <Button variant={bank.ok || bank.code !== "key_refused" ? "ghost" : "primary"} onClick={() => setOpen("key")}>New key</Button>
        <Button variant="ghost" onClick={() => setOpen("remove")}>Disconnect</Button>
      </div>
      <span className="basis-full empty:hidden"><FormError message={error} /></span>
      {open === "key" ? (
        <Modal open onClose={() => setOpen(null)} title="Use a new key" description="Make a restricted key in the same Stripe account with the same four permissions. The old one stops being used here at once. Then delete it in Stripe.">
          <KeyForm label="Use this key" onDone={() => setOpen(null)} />
        </Modal>
      ) : null}
      {open === "remove" ? (
        <Modal open onClose={() => setOpen(null)} title="Disconnect your Stripe account?" description="Selestial forgets the key. A run set for a later day stops, and that pay stays owed. Delete the key in Stripe too.">
          <FormError message={error} />
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="ghost" onClick={() => setOpen(null)}>Keep it</Button>
            <Button variant="primary" loading={busy} onClick={() => void run(async () => { await remove({ companyId }); setOpen(null); })}>Disconnect it</Button>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}

/** What keeps the money there until payday. Stripe sends most balances to the bank every day. */
export const KeepItThere = () => (
  <p className="flex items-start gap-3 text-[13px] leading-snug text-muted-foreground"><ShieldCheck aria-hidden className="size-5 shrink-0 text-brand-300" /><span><span className="font-medium text-strong">Keep enough in Stripe for payday.</span> Stripe usually sends your balance to your bank every day. Set payouts to manual in Stripe, or add money a few days before you pay.</span></p>
);
