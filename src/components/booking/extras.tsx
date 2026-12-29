"use client";

/**
 * What sits beside a booking rather than in it: credit with the company, a referral code, and, once it is made, its
 * calendar entries, its money, the agreement as it was signed and a public link to share. Each says only what the server
 * says: no balance before the email was proven, no saving before the price went down, no calendar before a confirmed visit.
 */
import { CalendarPlus, CopySimple, FileText, Gift, Receipt, ShareNetwork, Ticket, Wallet } from "@phosphor-icons/react";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { useQuery } from "convex/react";

import { HoldStatus, returnedForm, type CardFormView, type HoldLook } from "@/components/pay/card-hold";
import { Checkbox } from "@/components/ui/selection";
import { copiedLabel, COPY_REFUSED, useCopy } from "@/lib/app/clipboard";

import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { buyerOf, useBooking, type Result, type SessionView } from "./context";
import { Field, Notice } from "./parts";
import { moneyExact } from "./theme";

const LINK = "min-h-11 text-sm font-medium text-[color:var(--bk-brand-text)] underline underline-offset-2";

/** One small card with its title, closed until somebody wants it. */
function Small({ icon, title, open, onOpen, children }: { icon: ReactNode; title: string; open: boolean; onOpen: () => void; children: ReactNode }) {
  // The button that opened it is gone, so a keyboard or a screen reader goes on from the title.
  const heading = useRef<HTMLParagraphElement>(null);
  const pressed = useRef(false);
  useEffect(() => {
    if (open && pressed.current) heading.current?.focus();
  }, [open]);
  return (
    <section className="bk-card p-5 text-left text-sm" aria-label={title}>
      {open ? (
        <div className="space-y-3">
          <p ref={heading} tabIndex={-1} className="flex items-center gap-2 text-base font-semibold outline-none">
            {icon} {title}
          </p>
          {children}
        </div>
      ) : (
        <button type="button" onClick={() => { pressed.current = true; onOpen(); }} aria-expanded={false} className="flex min-h-11 w-full items-center gap-2 text-left font-medium">
          {icon} {title}
        </button>
      )}
    </section>
  );
}

function useAsk() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ask = async <T extends Result>(run: () => Promise<T>): Promise<T | null> => {
    setBusy(true);
    setError(null);
    const result = await run();
    setBusy(false);
    if (!result.ok) setError(result.why);
    return result.ok ? result : null;
  };
  return { busy, error, ask };
}

/** Credit with the company. A code goes to the email they gave; nothing about a balance is said until it is typed back. */
export function CreditBox() {
  const { view, company, actions } = useBooking();
  const [open, setOpen] = useState(false);
  const [sent, setSent] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const { busy, error, ask } = useAsk();
  const credit = view?.credit;
  if (!credit) return null;
  const icon = <Wallet className="h-5 w-5 text-[color:var(--bk-brand-text)]" aria-hidden weight="duotone" />;
  if (credit.verified) {
    const has = (credit.availableCents ?? 0) > 0;
    return (
      <Small icon={icon} title={`Your credit with ${company.name}`} open onOpen={() => undefined}>
        {has ? (
          <label className="flex min-h-11 cursor-pointer items-start gap-2">
            <Checkbox className="mt-0.5 shrink-0" checked={credit.use} disabled={busy} onCheckedChange={(on) => void ask(() => actions.useCredit(on))} />
            <span>
              Use it on this booking. You have {moneyExact(credit.availableCents!)}
              {credit.usedCents > 0 ? `, and ${moneyExact(credit.usedCents)} of it is taken off what you pay.` : "."}
            </span>
          </label>
        ) : (
          <p>There is no credit left to use on this booking.</p>
        )}
        {error ? <Notice tone="bad" title={error} /> : null}
      </Small>
    );
  }
  return (
    <Small icon={icon} title={`Have credit with ${company.name}?`} open={open} onOpen={() => setOpen(true)}>
      <p className="text-[color:var(--bk-muted-text)]">We&apos;ll email a code to {view.contact?.email ?? "the address you gave"} to check it&apos;s yours.</p>
      {sent ? (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            void ask(() => actions.enterCreditCode(code));
          }}
        >
          <p role="status">{sent}</p>
          <Field id="bk-credit-code" label="Code from the email">
            <input id="bk-credit-code" className="bk-input" inputMode="numeric" autoComplete="one-time-code" maxLength={7} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} />
          </Field>
          <button type="submit" disabled={busy || code.length !== 6} className="bk-btn-outline h-11 w-full text-sm">
            {busy ? "Checking…" : "Use my credit"}
          </button>
        </form>
      ) : null}
      <button
        type="button"
        disabled={busy}
        onClick={async () => {
          const result = await ask(() => actions.askCreditCode());
          if (result) {
            setCode("");
            setSent(result.words ?? "Check your email for a code.");
          }
        }}
        className={sent ? LINK : "bk-btn-outline h-11 w-full text-sm"}
      >
        {sent ? "Send another code" : busy ? "Sending…" : "Email me a code"}
      </button>
      {error ? <Notice tone="bad" title={error} /> : null}
    </Small>
  );
}

/** A referral code: typed here or brought by the link. What it saves is a line of the price, when there is one. */
export function ReferralBox() {
  const { view, actions } = useBooking();
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState("");
  const { busy, error, ask } = useAsk();
  const referral = view?.referral;
  if (!referral || view.status !== "active" || (!referral.open && !referral.given)) return null;
  const icon = <Ticket className="h-5 w-5 text-[color:var(--bk-brand-text)]" aria-hidden weight="duotone" />;
  if (referral.given)
    return (
      <Small icon={icon} title="Referral code" open onOpen={() => undefined}>
        <p>{referral.code ? `${referral.code} is on this booking.` : "This code can't be used on this booking. Codes are for new customers, and nobody can use their own."}</p>
      </Small>
    );
  return (
    <Small icon={icon} title="Have a referral code?" open={open} onOpen={() => setOpen(true)}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          void ask(() => actions.enterReferral(code));
        }}
      >
        <Field id="bk-referral" label="Referral code">
          <input id="bk-referral" className="bk-input uppercase" autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={20} value={code} onChange={(e) => setCode(e.target.value)} />
        </Field>
        <button type="submit" disabled={busy || !code.trim()} className="bk-btn-outline h-11 w-full text-sm">
          {busy ? "Checking…" : "Add code"}
        </button>
      </form>
      {error ? <Notice tone="bad" title={error} /> : null}
    </Small>
  );
}

/** The agreement's words, as plain headings and paragraphs. */
export function AgreementText({ markdown }: { markdown: string }) {
  return markdown.split("\n").map((line, i) =>
    line.startsWith("# ") ? (
      <p key={i} className="mb-2 text-base font-semibold">
        {line.slice(2)}
      </p>
    ) : line.startsWith("## ") ? (
      <p key={i} className="mt-3 font-semibold">
        {line.slice(3)}
      </p>
    ) : line ? (
      <p key={i} className="mt-1">
        {line}
      </p>
    ) : null,
  );
}

// ── Once it is made ─────────────────────────────────────────────────────────────────────

type Visit = SessionView["confirmation"]["visits"][number];
const stamp = (at: number) => new Date(at).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
const titleOf = (visit: Visit, company: string) => `${company} cleaning${visit.of > 1 ? ` (visit ${visit.visit} of ${visit.of})` : ""}`;

/** One file with every visit, each its own event: moving one in a calendar never moves the other. */
export function icsFor(visits: Visit[], reference: string, company: string): string {
  const event = (visit: Visit) => [
    "BEGIN:VEVENT",
    `UID:${reference}${visit.visit > 1 ? `-${visit.visit}` : ""}@selestial`,
    `DTSTAMP:${stamp(Date.now())}`,
    `DTSTART:${stamp(visit.startsAt)}`,
    `DTEND:${stamp(visit.endsAt)}`,
    `SUMMARY:${titleOf(visit, company).replace(/[\\;,]/g, "\\$&")}`,
    "END:VEVENT",
  ];
  return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Selestial//Booking//EN", ...visits.flatMap(event), "END:VCALENDAR"].join("\r\n");
}

/** Google's and Outlook's own "new event" pages, with the title and the time and nothing else about the customer. */
export function calendarUrls(visit: Visit, company: string): { google: string; outlook: string } {
  const google = new URLSearchParams({ action: "TEMPLATE", text: titleOf(visit, company), dates: `${stamp(visit.startsAt)}/${stamp(visit.endsAt)}` });
  const outlook = new URLSearchParams({ path: "/calendar/action/compose", rru: "addevent", subject: titleOf(visit, company), startdt: new Date(visit.startsAt).toISOString(), enddt: new Date(visit.endsAt).toISOString() });
  return { google: `https://calendar.google.com/calendar/render?${google}`, outlook: `https://outlook.live.com/calendar/0/deeplink/compose?${outlook}` };
}

/** For visits that are on the company's calendar now: never for a request, a payment on its way or a cancelled visit. */
export function CalendarLinks() {
  const { view, company } = useBooking();
  const visits = view?.confirmation.visits ?? [];
  if (!visits.length) return null;
  return (
    <div className="mt-4 space-y-2 border-t border-[rgb(var(--bk-brand-rgb)/0.15)] pt-4 text-sm">
      <p className="flex items-center gap-2 font-semibold">
        <CalendarPlus className="h-4 w-4 text-[color:var(--bk-brand-text)]" aria-hidden /> Add to your calendar
      </p>
      {visits.map((visit) => {
        const urls = calendarUrls(visit, company.name);
        const which = visits.length > 1 ? `, ${visit.visit === 1 ? "first" : "second"} visit` : "";
        return (
          <div key={visit.visit} className="flex flex-wrap items-center gap-2">
            {visits.length > 1 ? <span className="w-full text-xs text-[color:var(--bk-muted-text)]">{visit.visit === 1 ? "First visit" : "Second visit"}</span> : null}
            <a href={urls.google} target="_blank" rel="noopener noreferrer" aria-label={`Google Calendar${which}`} className="bk-btn-outline h-11 flex-1 px-3 text-sm">
              Google
            </a>
            <a href={urls.outlook} target="_blank" rel="noopener noreferrer" aria-label={`Outlook${which}`} className="bk-btn-outline h-11 flex-1 px-3 text-sm">
              Outlook
            </a>
          </div>
        );
      })}
      <a href={`data:text/calendar;charset=utf-8,${encodeURIComponent(icsFor(visits, view!.confirmation.reference, company.name))}`} download="booking.ics" className="bk-btn-outline h-11 w-full text-sm">
        Apple or another calendar (.ics)
      </a>
    </div>
  );
}

/** What was paid and what is left, from the invoice, with the ways to pay the rest or take back a saved card. */
export function MoneyBox() {
  const { view, actions } = useBooking();
  const { busy, error, ask } = useAsk();
  const [asked, setAsked] = useState(false);
  const money = view?.confirmation.money;
  if (!money) return null;
  const card = view.confirmation.savedCard;
  const rows: [string, number, "less" | null][] = [["Total", money.totalCents, null], ["Your credit", money.creditCents, "less"], ["Paid", money.paidCents, "less"], ["Refunded", money.refundedCents, null], ["On its way from your bank", money.processingCents, "less"]];
  return (
    <section aria-label="Payment" className="bk-card space-y-3 p-5 text-left text-sm">
      <p className="flex items-center gap-2 text-base font-semibold">
        <Receipt className="h-5 w-5 text-[color:var(--bk-brand-text)]" aria-hidden weight="duotone" /> Payment
      </p>
      <dl className="space-y-2">
        {rows
          .filter(([label, cents]) => label === "Total" || cents > 0)
          .map(([label, cents, sign]) => (
            <div key={label} className="flex items-baseline justify-between gap-4">
              <dt>{label}</dt>
              <dd className="font-medium tabular-nums">
                {sign ? "−" : ""}
                {moneyExact(cents)}
              </dd>
            </div>
          ))}
        <div className="flex items-baseline justify-between gap-4 border-t border-[color:var(--bk-hairline)] pt-2 font-semibold">
          <dt>{money.leftCents > 0 ? "Left to pay" : "Nothing left to pay"}</dt>
          <dd className="tabular-nums">{moneyExact(money.leftCents)}</dd>
        </div>
      </dl>
      {money.leftCents > 0 && view.quote?.balanceTerms ? <p className="text-xs text-[color:var(--bk-muted-text)]">{view.quote.balanceTerms}</p> : null}
      {money.payUrl ? (
        <a href={money.payUrl} target="_blank" rel="noopener noreferrer" className="bk-btn-outline h-11 w-full text-sm">
          Pay {moneyExact(money.askedCents)}
        </a>
      ) : null}
      {card ? (
        <div className="space-y-2 rounded-lg border border-[color:var(--bk-hairline)] p-3">
          <p className="[overflow-wrap:anywhere]">
            <span className="font-medium">{card.method}</span> is saved. You agreed: {card.words}
          </p>
          {asked ? (
            <div className="space-y-2">
              <p>Stop future charges to this card? What you still owe is sent to you as a link instead.</p>
              <div className="flex gap-2">
                <button type="button" disabled={busy} onClick={() => void ask(() => actions.stopCard())} className="bk-btn-outline h-11 flex-1 text-sm">
                  {busy ? "Stopping…" : "Stop charges"}
                </button>
                <button type="button" onClick={() => setAsked(false)} className="bk-btn-outline h-11 flex-1 text-sm">
                  Keep it
                </button>
              </div>
            </div>
          ) : (
            <button type="button" onClick={() => setAsked(true)} className={LINK}>
              Stop using this card
            </button>
          )}
        </div>
      ) : null}
      {view.confirmation.hold ? <HoldOnCard hold={view.confirmation.hold} /> : null}
      {error ? <Notice tone="bad" title={error} /> : null}
    </section>
  );
}

const HOLD_LOOK: HoldLook = { button: "bk-btn h-12 w-full text-base", quiet: "bk-btn-outline inline-flex h-11 w-full items-center justify-center text-sm", box: "rounded-lg border border-[color:var(--bk-hairline)] bg-white p-4", muted: "text-sm text-[color:var(--bk-muted-text)]", bad: "text-sm text-red-700" };

/** The hold on their card for this visit, drawn apart from what was paid. */
function HoldOnCard({ hold }: { hold: NonNullable<SessionView["confirmation"]["hold"]> }) {
  const { actions, company, token, view } = useBooking();
  const [formId, setFormId] = useState<string | null>(returnedForm);
  const form = useQuery(api.bookingSessions.cardForm, token && formId ? { token, formId: formId as Id<"cardForms"> } : "skip") as CardFormView | null | undefined;
  return (
    <div className="rounded-lg border border-dashed border-[rgb(var(--bk-brand-rgb)/0.45)] p-3">
      <HoldStatus
        hold={{ ...hold, payUrl: null }}
        look={HOLD_LOOK}
        brand={company.brandColor}
        money={moneyExact}
        formId={formId}
        onFormId={setFormId}
        form={form}
        buyer={buyerOf(view)}
        entered={(id, source) => actions.cardEntered(id, source)}
        open={async (clientKey) => {
          const answer = await actions.openHoldCard(clientKey);
          return answer.ok && answer.formId ? { ok: true, formId: answer.formId } : { ok: false, why: answer.ok ? "The card form couldn't be opened. Please try again." : answer.why };
        }}
        returned={(formId) => actions.cardReturned(formId)}
        stop={async () => {
          const answer = await actions.stopCard();
          return answer.ok ? { ok: true } : { ok: false, why: answer.why };
        }}
      />
    </div>
  );
}

/** Exactly what was signed, by whom and when. */
export function SignedAgreement() {
  const signed = useBooking().view?.confirmation.signed;
  if (!signed) return null;
  const on = new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", year: "numeric" }).format(new Date(signed.at));
  return (
    <details className="bk-card p-5 text-left text-sm">
      <summary className="flex min-h-11 cursor-pointer items-center gap-2 font-semibold">
        <FileText className="h-5 w-5 text-[color:var(--bk-brand-text)]" aria-hidden weight="duotone" /> Your signed agreement
      </summary>
      <p className="mt-2 text-[color:var(--bk-muted-text)]">
        Signed by {signed.signerName} on {on}.
      </p>
      <div tabIndex={0} role="region" aria-label={signed.title} className="mt-3 max-h-80 overflow-y-auto rounded-lg border border-[color:var(--bk-hairline)] bg-[var(--bk-muted)] p-4 text-[13px] leading-relaxed">
        <AgreementText markdown={signed.markdown} />
      </div>
    </details>
  );
}

/** The public booking page with this customer's code. It holds nothing private: no link to their booking, no name, no home. */
export function ShareBox() {
  const { view, company, actions } = useBooking();
  const [link, setLink] = useState<string | null>(null);
  const { state: copyState, copy } = useCopy();
  const { busy, error, ask } = useAsk();
  const share = view?.confirmation.share;
  if (!share) return null;
  const gets = [
    share.friend ? `Somebody new who books with your link gets ${share.friend}.` : "",
    share.rewardCents > 0 ? `You get ${moneyExact(share.rewardCents)} in credit once their first visit is finished${share.rewardDays ? `, to use within ${share.rewardDays} days` : ""}.` : "",
  ].filter(Boolean);
  const canShare = typeof navigator !== "undefined" && typeof navigator.share === "function";
  return (
    <section aria-label="Share" className="bk-card space-y-3 p-5 text-left text-sm">
      <p className="flex items-center gap-2 text-base font-semibold">
        <Gift className="h-5 w-5 text-[color:var(--bk-brand-text)]" aria-hidden weight="duotone" /> Know somebody who needs {company.name}?
      </p>
      {gets.length ? <p>{gets.join(" ")}</p> : null}
      {link ? (
        <>
          <Field id="bk-share-link" label="Your link">
            <input id="bk-share-link" className="bk-input" readOnly value={link} onFocus={(e) => e.target.select()} />
          </Field>
          <div className="flex gap-2">
            <button type="button" onClick={() => void copy(link)} className="bk-btn-outline h-11 flex-1 text-sm">
              <CopySimple className="h-4 w-4" aria-hidden /> {copiedLabel(copyState, "Copy")}
            </button>
            {canShare ? (
              <button type="button" onClick={() => void navigator.share({ title: company.name, url: link }).catch(() => undefined)} className="bk-btn-outline h-11 flex-1 text-sm">
                <ShareNetwork className="h-4 w-4" aria-hidden /> Share
              </button>
            ) : null}
          </div>
          <p role="status" className="sr-only">
            {copyState === "copied" ? "The link was copied." : copyState === "failed" ? COPY_REFUSED : ""}
          </p>
        </>
      ) : (
        <button
          type="button"
          disabled={busy}
          onClick={async () => {
            const result = await ask(() => actions.shareCode());
            if (result) setLink(`${window.location.origin}${share.path}${result.code ? `?ref=${result.code}` : ""}`);
          }}
          className="bk-btn-outline h-11 w-full text-sm"
        >
          {busy ? "Getting your link…" : "Get my link"}
        </button>
      )}
      {error ? <Notice tone="bad" title={error} /> : null}
    </section>
  );
}
