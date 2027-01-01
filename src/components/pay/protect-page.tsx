"use client";

/**
 * The private card page (/c/protect/<token>): a customer the office booked reads what a hold on their card would be and decides,
 * and any customer whose card needs attention fixes it. The box starts empty, and only this page can tick it.
 */
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useRef, useState } from "react";

import { problemWords } from "@/components/cleaner/shell";
import { Checkbox } from "@/components/ui/selection";
import { usd } from "@/lib/app/finance";
import { phoneWords } from "@/lib/app/client-words";

import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { CardForm, HoldStatus, returnedForm, type CardFormView, type HoldLook } from "./card-hold";

type View = NonNullable<FunctionReturnType<typeof api.protect.view>>;
const LOOK: HoldLook = {
  button: "h-12 w-full rounded-xl bg-primary px-4 text-base font-semibold text-primary-foreground disabled:opacity-60",
  quiet: "inline-flex h-11 items-center justify-center rounded-xl border border-border px-4 text-sm font-medium text-strong disabled:opacity-60",
  box: "rounded-xl border border-border bg-background p-4",
  muted: "text-sm text-muted-foreground",
  bad: "text-sm text-destructive-foreground",
};

export function ProtectPage({ token }: { token: string }) {
  const view = useQuery(api.protect.view, { token });
  if (view === undefined) return <Shell><div aria-busy="true" className="grid gap-3"><div className="h-40 animate-pulse rounded-3xl bg-muted motion-reduce:animate-none" /><div className="h-64 animate-pulse rounded-3xl bg-muted motion-reduce:animate-none" /></div></Shell>;
  if (view === null) {
    return (
      <Shell>
        <Panel>
          <h1 className="text-lg font-semibold text-strong">This link has ended</h1>
          <p className="mt-1 text-sm text-muted-foreground">Card links work for a few days, and a newer one replaces an older one. Nothing was charged. Ask the company that sent it for a new link.</p>
        </Panel>
      </Shell>
    );
  }
  return (
    <Shell>
      <Panel>
        <p className="text-sm font-medium text-muted-foreground [overflow-wrap:anywhere]">{view.company.name}</p>
        <h1 className="mt-1 text-xl font-semibold text-strong">{view.hold ? "Your card for this visit" : "Set up your card for this visit"}</h1>
        <dl className="mt-4 grid gap-2 text-sm">
          <Line label="Visit" value={view.visit ? `${view.visit.label}${view.visit.status === "cancelled" ? " (cancelled)" : ""}` : "To be agreed"} />
          <Line label="For" value={view.service} />
          <Line label="Total" value={usd(view.money.totalCents)} />
          {view.money.paidCents > 0 ? <Line label="Paid" value={usd(view.money.paidCents)} /> : null}
          {view.money.creditCents > 0 ? <Line label="Credit" value={usd(view.money.creditCents)} /> : null}
          <Line label="Still owed" value={usd(view.money.leftCents)} strong />
        </dl>
      </Panel>
      <Panel>{view.hold && !view.offer ? <Existing token={token} view={view} hold={view.hold} /> : view.offer ? <Offer token={token} view={view} offer={view.offer} ended={view.hold} /> : <p className="text-sm text-muted-foreground">{view.noOffer ?? "There's nothing to do here right now."}</p>}</Panel>
      <p className="px-2 text-center text-xs text-muted-foreground">
        Questions? {view.company.phone ? `Call ${phoneWords(view.company.phone)}. ` : ""}{view.company.email ? `Email ${view.company.email}.` : view.company.phone ? "" : `Contact ${view.company.name}.`} Your card is typed into {view.provider}&apos;s form. {view.company.name} never sees the number.
      </p>
    </Shell>
  );
}

/** Gives Square's one-time token to the backend. */
async function cardEntered(token: string, formId: string, source: string, enter: (args: { token: string; formId: Id<"cardForms">; source: string }) => Promise<unknown>): Promise<{ ok: true } | { ok: false; why: string }> {
  try {
    const answer = (await enter({ token, formId: formId as Id<"cardForms">, source })) as { ok?: boolean; refused?: string };
    return answer.ok ? { ok: true } : { ok: false, why: answer.refused ?? "The card couldn't be saved. Please try again." };
  } catch (error) {
    return { ok: false, why: problemWords(error) };
  }
}

const useCardForm = (token: string, formId: string | null): CardFormView | null | undefined => useQuery(api.protect.form, formId ? { token, formId: formId as Id<"cardForms"> } : "skip") as CardFormView | null | undefined;

function Existing({ token, view, hold }: { token: string; view: View; hold: NonNullable<View["hold"]> }) {
  const openCard = useMutation(api.protect.openCard);
  const returned = useMutation(api.protect.returned);
  const withdraw = useMutation(api.protect.withdraw);
  const enter = useMutation(api.protect.cardEntered);
  const [formId, setFormId] = useState<string | null>(returnedForm);
  const form = useCardForm(token, formId);
  return (
    <HoldStatus
      hold={hold}
      look={LOOK}
      brand={view.company.brandColor ?? undefined}
      money={usd}
      formId={formId}
      onFormId={setFormId}
      form={form}
      open={async (clientKey) => {
        try {
          const answer = await openCard({ token, clientKey });
          return "formId" in answer && answer.formId ? { ok: true, formId: answer.formId } : { ok: false, why: ("refused" in answer && answer.refused) || "The form couldn't be opened. Please try again." };
        } catch (error) {
          return { ok: false, why: problemWords(error) };
        }
      }}
      returned={async (formId) => void (await returned({ token, formId: formId as Id<"cardForms"> }).catch(() => { /* The provider's own notice brings the same answer a little later. */ }))}
      entered={(formId, source) => cardEntered(token, formId, source, enter)}
      stop={async () => {
        try {
          await withdraw({ token });
          return { ok: true };
        } catch (error) {
          return { ok: false, why: problemWords(error) };
        }
      }}
    />
  );
}

/** `ended`: what became of an earlier hold, said first. Agreeing again is a new decision, and nobody has to. */
function Offer({ token, view, offer, ended }: { token: string; view: View; offer: NonNullable<View["offer"]>; ended: View["hold"] }) {
  const agree = useMutation(api.protect.agree);
  const returned = useMutation(api.protect.returned);
  const enter = useMutation(api.protect.cardEntered);
  const [ticked, setTicked] = useState(false);
  const [formId, setFormId] = useState<string | null>(returnedForm);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const key = useRef<string | null>(null);
  const form = useCardForm(token, formId);
  const day = new Intl.DateTimeFormat("en-US", { timeZone: view.timezone, weekday: "long", month: "long", day: "numeric" }).format(new Date(offer.placedAt));
  const begin = async () => {
    setBusy(true);
    setError(null);
    key.current ??= `agree-${crypto.randomUUID()}`;
    try {
      const answer = await agree({ token, hash: offer.hash, clientKey: key.current });
      key.current = null;
      if ("formId" in answer && answer.formId) setFormId(answer.formId);
      else {
        setError(("refused" in answer && answer.refused) || "The form couldn't be opened. Please try again.");
        setTicked(false);
      }
    } catch (caught) {
      setError(problemWords(caught));
    }
    setBusy(false);
  };
  return (
    <div className="space-y-4">
      {ended ? (
        <div className="space-y-3 border-b border-border pb-4">
          <div role="status">
            <p className="font-semibold text-strong">{ended.title}</p>
            <p className="mt-1 text-sm text-muted-foreground">{ended.body}</p>
          </div>
          {ended.payUrl ? <a href={ended.payUrl} className={LOOK.quiet}>Pay {usd(ended.askedCents)} now instead</a> : null}
        </div>
      ) : null}
      {ended ? <h2 className="font-semibold text-strong">Would you like to agree to a new hold?</h2> : null}
      <dl className="grid gap-2 text-sm">
        <Line label="Charged today" value={usd(0)} />
        <Line label="Temporary hold" value={`Up to ${usd(offer.capCents)}, ${offer.soon ? "once your card is saved" : `around ${day}`}`} strong />
        <Line label="Collected" value="Only after your finished visit is reviewed" />
        <Line label="If you cancel" value="The hold is released" />
      </dl>
      <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-border p-3 text-sm">
        <Checkbox className="mt-0.5 shrink-0" checked={ticked} disabled={busy || formId !== null} onCheckedChange={(on) => setTicked(on)} />
        <span className="[overflow-wrap:anywhere]">{offer.words}</span>
      </label>
      {formId ? (
        <CardForm form={form} look={LOOK} brand={view.company.brandColor ?? undefined} label="Save this card" onSource={(source) => cardEntered(token, formId, source, enter)} onReturned={async () => void (await returned({ token, formId: formId as Id<"cardForms"> }).catch(() => { /* The provider's own notice brings the same answer a little later. */ }))} onAgain={() => { setFormId(null); void begin(); }} />
      ) : (
        <button type="button" disabled={!ticked || busy} onClick={() => void begin()} className={LOOK.button}>
          {busy ? "Opening…" : "Agree and add my card"}
        </button>
      )}
      {error ? <p role="alert" className={LOOK.bad}>{error}</p> : null}
      <p className="text-sm text-muted-foreground">Rather not? Leave this page and contact {view.company.name} about another way to pay. Nothing happens unless you agree here.</p>
    </div>
  );
}

function Line({ label, value, strong = false }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className={`text-right tabular-nums [overflow-wrap:anywhere] ${strong ? "font-semibold text-strong" : "text-strong"}`}>{value}</dd>
    </div>
  );
}
const Shell = ({ children }: { children: React.ReactNode }) => <main className="mx-auto grid w-full max-w-lg gap-4 px-4 py-8">{children}</main>;
const Panel = ({ children }: { children: React.ReactNode }) => <section className="rounded-3xl border border-border bg-card p-5 sm:p-6">{children}</section>;
