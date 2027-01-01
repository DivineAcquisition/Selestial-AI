"use client";

/**
 * Finance › Team Pay › bank transfers. The company's bank on top and a ribbon to everyone it can pay; whoever has no bank yet
 * has a dashed one, and a note with their link to send. The bank is chosen, and each contractor sets up theirs, on Stripe's
 * own page: nobody types a bank number here, and nothing on this page moves money.
 */
import { useMutation } from "convex/react";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { Answer, IconTile, WHITE } from "@/components/app/white-glass";
import { BankIcon, CheckCircle2, CircleDashed, HandCoinsIcon, ReceiptIcon, RefreshCw, ShieldCheck, type LucideIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { usd } from "@/lib/app/finance";
import { cn } from "@/lib/utils";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { FEE_RATE_WORDS, PAYOUT_RATE_WORDS } from "../../../../../convex/lib/finance/connectFees";
import { Chip, PayNote, Sandbox } from "../ach-parts";
import { AchSetup } from "../ach-setup";
import { BankPage, notYet, type ConnectView } from "../connect-setup";
import { KeepItThere, OwnStripePanel, OwnStripeSteps } from "../own-stripe";
import { PayFace } from "../pay-shared";
import { goTo, usePay, type PayNav } from "./data";
import { NoteDialog } from "./dialogs";
import { FlowCard, RibbonFlow } from "./flow";
import { first } from "./look";

export function PayBank({ nav }: { nav: PayNav }) {
  const pay = usePay(null);
  const back = { label: "Back to Team pay", go: () => goTo(nav, {}) };
  if (!pay) return <div aria-busy className="grid gap-5"><Skeleton className="h-12 w-72 rounded-xl" /><Skeleton className="h-32 rounded-3xl" /><Skeleton className="h-52 rounded-3xl" /></div>;
  if (pay.connect) return <Connect data={pay.connect} nav={nav} back={back} />;
  if (pay.setup?.configured) return <div className="grid gap-5"><Answer over={<span className="flex items-center gap-2">Bank transfers {pay.setup.sandbox ? <Sandbox /> : null}</span>} title="From your own Stripe account." back={back} /><AchSetup data={pay.setup} /></div>;
  return <div className="grid gap-5"><Answer over="Bank transfers" title="You pay your team yourself." back={back} /><p className={cn("rounded-3xl px-5 py-6 text-sm leading-relaxed text-muted-foreground", WHITE)}>Paying straight to a contractor&apos;s bank isn&apos;t open to your company yet. Pay the way you usually do and record it, and Selestial keeps the books.</p></div>;
}

function Connect({ data, nav, back }: { data: ConnectView; nav: PayNav; back: { label: string; go: () => void } }) {
  const { companyId } = useCompany();
  const check = useMutation(api.connectPay.checkBank);
  const { busy, error, run } = useRun();
  const [write, setWrite] = useState<{ cleanerId: Id<"cleaners">; name: string } | null>(null);
  const { bank, own } = data;
  const todo = data.contractors.filter((c) => !c.ready), ready = data.contractors.length - todo.length;
  const on = bank.ok && data.sending;
  const title = own && !bank.ok ? (notYet(data) ? "Connect your company’s Stripe." : own.checking ? "Checking with Stripe." : "Your Stripe account needs you.") : !bank.ok ? (bank.code === "bank_none" ? "Connect the bank you pay from." : bank.code === "bank_owed" ? "New runs are paused." : "Your bank needs you.") : !data.contractors.length ? `Your ${own ? "Stripe account" : "bank"} is ready.` : !todo.length ? (ready === 1 ? "Everything is ready." : `All ${ready} can be paid.`) : todo.length === 1 ? `Only ${first(todo[0].name)}’s bank is left.` : `${ready} of ${data.contractors.length} can be paid.`;
  const facts: { icon: LucideIcon; title: string; detail: string }[] = own ? [
    { icon: ReceiptIcon, title: "No fee from Selestial", detail: `Stripe charges your account ${PAYOUT_RATE_WORDS}.` },
    { icon: HandCoinsIcon, title: "Your money stays yours", detail: `It goes from your Stripe to theirs. Selestial never holds it.${data.runLimitCents ? ` One run can be up to ${usd(data.runLimitCents)}.` : ""}` },
    { icon: ShieldCheck, title: "Only you can approve", detail: "Every run, every time. Nobody is paid until you say yes." },
  ] : [
    { icon: ReceiptIcon, title: `Transfer fee: ${FEE_RATE_WORDS}`, detail: `and what Stripe charges to pay them, as it is: ${PAYOUT_RATE_WORDS}` },
    { icon: HandCoinsIcon, title: "They keep it all", detail: `No fee comes off their pay. One run can be up to ${usd(data.runLimitCents)}.` },
    { icon: ShieldCheck, title: "Only you can approve", detail: "Every run, every time. Your bank is charged only for a run you approve." },
  ];
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
      <Answer over={<span className="flex items-center gap-2">Bank transfers {data.sandbox ? <Sandbox /> : null}</span>} title={title} back={back} actions={<><Chip tone={on ? "success" : "muted"}>{on ? "Transfers are on" : bank.ok ? "Transfers are off" : "Not on yet"}</Chip>{own && !bank.ok ? null : <Button variant="outline" size="lg" loading={busy} onClick={() => void run(() => check({ companyId }))}><RefreshCw aria-hidden /> Check with Stripe</Button>}</>} />
      <FormError message={error} />
      {!bank.ok && bank.code === "bank_owed" ? <PayNote alert title={`${bank.owedCents ? `${usd(bank.owedCents)} is` : "Money is"} owed for an earlier run`}>{bank.words} {bank.next}</PayNote> : null}
      {data.feesDueCents ? <PayNote title={`Your next run also has ${usd(data.feesDueCents)}`}>That is what Stripe charged for an earlier one.</PayNote> : null}
      {bank.ok && !data.sending ? <PayNote title="Bank transfers are turned off right now">{own ? "Nobody can be paid this way until Selestial turns them on. You can finish setting up." : "Nothing can be charged until Selestial turns them on."}</PayNote> : null}
      {own && notYet(data) ? <OwnStripeSteps cards={own.cards} /> : <RibbonFlow
        label="Your contractors"
        flows={data.contractors.map((c) => ({ id: c.cleanerId, cents: 14_000, look: bank.ok && c.ready ? "solid" : "waiting" }))}
        most={5}
        least={200}
        traced={!bank.ok}
        panel={(wide) => own ? <OwnStripePanel data={data} wide={wide} /> : (
          <div className="flex flex-wrap items-center gap-x-5 gap-y-4">
            {wide ? <IconTile icon={BankIcon} className="size-14 rounded-2xl [&_svg]:size-7" /> : null}
            <div className="min-w-0 flex-1 basis-56">
              <p className="text-sm text-muted-foreground">Your bank</p>
              <p className={cn("font-semibold tracking-[-0.035em]", bank.ok ? "text-[#4a20c8] dark:text-brand-200" : "text-strong", wide ? "text-2xl" : "text-xl")}>{bank.ok ? `${bank.name} ending ${bank.last4}` : bank.code === "bank_none" ? "Connect the bank your team is paid from" : bank.code === "bank_owed" ? "Settle what's owed first" : bank.words}</p>
              <p className="mt-0.5 text-[13px] leading-snug text-muted-foreground">{bank.ok ? "Charged only for a pay run you approve." : bank.code === "bank_none" ? "A business account, chosen on Stripe's own page. Selestial never sees your bank login or account number." : bank.code === "bank_owed" ? "Once it's settled, connect the bank your next run is paid from." : bank.next}</p>
            </div>
            <BankPage data={data} />
          </div>
        )}
      >
        {(card, wide) => data.contractors.map((c) => {
          const next = bank.ok && todo.find((x) => x.canFinish)?.cleanerId === c.cleanerId;
          return (
            <FlowCard key={c.cleanerId} ref={card(c.cleanerId)} trace={next} className={cn(wide ? "flex flex-col p-5" : "px-4 py-3.5")}>
              <div className={cn("flex items-center gap-3", wide && "mb-4 justify-between")}><PayFace name={c.name} size="md" className={c.ready ? undefined : "opacity-70"} />{wide ? null : <Who c={c} />}{c.ready ? <CheckCircle2 aria-hidden className="size-6 shrink-0 text-brand-300" /> : <CircleDashed aria-hidden className="size-6 shrink-0 text-[#b3a9cf]" />}</div>
              {wide ? <Who c={c} /> : null}
              {!c.canFinish || (own && !bank.ok) ? (wide ? <Button variant="outline" size="lg" className="mt-auto w-full" onClick={() => goTo(nav, { view: "person", cleaner: c.cleanerId })}>Open</Button> : null) : <Button variant={next ? "primary" : "outline"} size="lg" className={cn("w-full", wide ? "mt-auto" : "mt-3")} onClick={() => setWrite({ cleanerId: c.cleanerId, name: c.name })}>Send {first(c.name)} the link</Button>}
            </FlowCard>
          );
        })}
      </RibbonFlow>}
      {own && bank.ok ? <KeepItThere /> : null}
      {data.contractors.length ? null : <p className={cn("rounded-3xl px-5 py-6 text-sm text-muted-foreground", WHITE)}><span className="block text-base font-semibold text-strong">No independent contractors yet.</span>Employees are paid through payroll.</p>}
      <ul aria-label="How it works" className="grid gap-3 @3xl/main:grid-cols-3">
        {facts.map((f) => <li key={f.title} className={cn("flex items-start gap-3 rounded-2xl px-4 py-3.5", WHITE)}><IconTile icon={f.icon} /><span className="min-w-0"><span className="block text-[0.95rem] leading-snug font-semibold text-strong">{f.title}</span><span className="mt-0.5 block text-[13px] leading-snug text-muted-foreground">{f.detail}</span></span></li>)}
      </ul>
      {data.sandbox ? <p className="text-[13px] text-muted-foreground">This is Stripe&apos;s test mode: no real money moves.</p> : null}
      {write ? <NoteDialog about={{ kind: "bank", cleanerId: write.cleanerId }} title={`Send ${first(write.name)} the link`} onClose={() => setWrite(null)} /> : null}
    </div>
  );
}

const Who = ({ c }: { c: ConnectView["contractors"][number] }) => (
  <span className="mb-4 min-w-0 flex-1 max-[640px]:mb-0">
    <span className="block truncate text-base font-semibold tracking-[-0.02em] text-strong">{c.name}</span>
    <span className={cn("block text-[13px] leading-snug", c.ready ? "text-muted-foreground" : "font-medium text-destructive-foreground")}>{c.ready ? c.bank?.replace("Bank ending", "bank ending") : c.words}</span>
    {c.ready || !c.next ? null : <span className="mt-0.5 block text-[13px] leading-snug text-muted-foreground">{c.next}</span>}
  </span>
);
