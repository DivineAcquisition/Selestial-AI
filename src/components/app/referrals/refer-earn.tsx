"use client";

/**
 * Refer & earn (/app/referrals): the Selestial app's entry point to Selestial Partners. One identity, one referral
 * relationship, one ledger: everything here reads and writes the same partner record, links, referrals,
 * commissions and payouts as the partner portal (convex/partners.ts). Nothing on this page is computed or stored
 * separately.
 *
 * The reward belongs to the person signed in, never to their company: teammates each have their own partner
 * record (or none) and never see one another's earnings. Copying or sharing a link records nothing; only the
 * backend's verified events (a company created through the link, a verified plan payment) appear here.
 *
 * Commission terms are shown only once Selestial publishes them (me.rules). Until then the page says so and
 * activation stays closed, so a draft is never presented as an offer.
 */
import { ArrowRight, ArrowSquareOut, Bank, CaretDown, ChatText, CheckCircle, Clock, Copy, EnvelopeSimple, Gift, HourglassMedium, QrCode, ShareNetwork, ShieldCheck, Sparkle, UserCirclePlus, Warning, X } from "@phosphor-icons/react";
import { useAction, useMutation, useQuery } from "convex/react";
import QRCode from "qrcode";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";

import { FormError, useRun } from "@/components/app/form";
import { PageHeader } from "@/components/app/shell";
import { BorderBeam } from "@/components/ui/border-beam";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { trayGroup, trayOn } from "@/components/ui/selection/tokens";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";

export type Me = NonNullable<ReturnType<typeof useQuery<typeof api.partners.me>>>;
type Rules = NonNullable<Me["rules"]>;
export type Overview = NonNullable<ReturnType<typeof useQuery<typeof api.partners.overview>>>;

export const money = (cents: number) => {
  const sign = cents < 0 ? "−" : "";
  const abs = Math.abs(cents);
  return `${sign}$${(abs / 100).toLocaleString("en-US", { minimumFractionDigits: abs % 100 === 0 ? 0 : 2, maximumFractionDigits: 2 })}`;
};
const pct = (bps: number) => `${bps / 100}%`;
const day = (at: number) => new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
const dayUtc = (at: number) => new Date(at).toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "UTC" });

/** The commission sentence, from published rules only. */
export function rewardSentence(rules: Rules): string {
  return `Earn ${pct(rules.rateBps)} of what a business you refer pays for its first ${rules.paidInvoices} paid plan invoices, after discounts and before tax.`;
}

const card = "relative overflow-hidden rounded-2xl border border-border bg-card shadow-[0_1px_2px_rgba(33,26,53,0.04)]";
const eyebrow = "text-xs font-semibold text-brand-300";

export function ReferEarnPage({ linkOrigin, termsHref, portalHref }: { linkOrigin: string | null; termsHref: string; portalHref: string }) {
  const me = useQuery(api.partners.me, {});
  const overview = useQuery(api.partners.overview, me?.partner ? {} : "skip");
  return <ReferEarnView me={me} overview={overview} linkOrigin={linkOrigin} termsHref={termsHref} portalHref={portalHref} />;
}

/** The page from data alone, so its states can be rendered and checked without a backend. */
export function ReferEarnView({ me, overview, linkOrigin, termsHref, portalHref }: { me: Me | undefined; overview: Overview | null | undefined; linkOrigin: string | null; termsHref: string; portalHref: string }) {
  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader title="Refer & earn" lead="Introduce other cleaning-business owners to Selestial and earn cash when they become paying customers." />
      {me === undefined ? (
        <Loading />
      ) : !me.partner ? (
        <Introduction me={me} termsHref={termsHref} />
      ) : (
        <PartnerView me={me} partner={me.partner} overview={overview} linkOrigin={linkOrigin} termsHref={termsHref} portalHref={portalHref} />
      )}
    </div>
  );
}

function Loading() {
  return (
    <div className="grid gap-4" aria-busy="true" aria-label="Loading Refer & earn">
      <Skeleton className="h-40 rounded-2xl" />
      <div className="grid gap-3 sm:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-24 rounded-2xl" />
        ))}
      </div>
      <Skeleton className="h-56 rounded-2xl" />
    </div>
  );
}

// ── First visit ─────────────────────────────────────────────────────────────────────────────────

const JOURNEY = [
  { icon: ShareNetwork, title: "You share your link", body: "Send it to an owner you know. You choose who, where and when." },
  { icon: UserCirclePlus, title: "They create their account", body: "The link is remembered when they sign up for Selestial." },
  { icon: CheckCircle, title: "They pay for a plan", body: "Commission is recorded only from verified plan payments." },
  { icon: Bank, title: "You get paid", body: "After a short holding period, paid to your bank through Stripe." },
] as const;

function Introduction({ me, termsHref }: { me: Me; termsHref: string }) {
  const [open, setOpen] = useState(false);
  const published = Boolean(me.rules);
  return (
    <div className="grid gap-4">
      <section className={cn(card, "p-6 sm:p-8")}>
        <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-40 bg-gradient-to-b from-brand-500/10 to-transparent" />
        <div aria-hidden className="pointer-events-none absolute -top-24 -right-20 size-72 rounded-full bg-brand-500/15 blur-3xl" />
        <div className="relative grid gap-8 lg:grid-cols-[1.15fr_1fr] lg:items-center">
          <div>
            <p className="mb-3 inline-flex items-center gap-1.5 rounded-full border border-brand-500/20 bg-secondary px-2.5 py-1 text-xs font-semibold text-secondary-foreground">
              <Gift size={14} weight="duotone" aria-hidden /> Selestial Partners
            </p>
            <h2 className="font-heading text-2xl leading-tight tracking-tight text-strong sm:text-[1.85rem]">Know another cleaning owner who could use an AI team?</h2>
            <p className="mt-3 max-w-xl text-[15px] leading-relaxed text-muted-foreground">Introduce them to Selestial and earn cash when they become an eligible paying customer.</p>
            {published ? (
              <p className="mt-4 flex items-start gap-2 rounded-xl border border-brand-500/15 bg-brand-subtle px-3.5 py-2.5 text-sm text-strong">
                <Sparkle size={16} weight="duotone" className="mt-0.5 shrink-0 text-[#6838ef] dark:text-brand-300" aria-hidden />
                <span>{rewardSentence(me.rules!)}</span>
              </p>
            ) : (
              <p className="mt-4 flex items-start gap-2 rounded-xl border border-border bg-muted/40 px-3.5 py-2.5 text-sm text-muted-foreground">
                <Clock size={16} weight="duotone" className="mt-0.5 shrink-0" aria-hidden />
                <span>The commission terms haven&rsquo;t been published yet, so there&rsquo;s no offer to show. Referral links open here as soon as they are.</span>
              </p>
            )}
            {!open ? (
              <div className="mt-6 flex flex-wrap items-center gap-3">
                <Button size="lg" variant="gradient" onClick={() => setOpen(true)} disabled={!published || !me.emailVerified}>
                  {me.customer ? "Get my referral link" : "Apply for a referral link"} <ArrowRight size={16} aria-hidden />
                </Button>
                <a href={termsHref} target="_blank" rel="noopener" className="text-sm font-medium text-brand-300 hover:underline">
                  Program terms
                </a>
              </div>
            ) : null}
            {!me.emailVerified ? <p className="mt-3 text-sm text-warning-foreground">Confirm your email address in My account &amp; security first.</p> : null}
          </div>
          <ol aria-label="How a referral becomes cash" className="relative grid gap-2.5">
            {JOURNEY.map((step, i) => (
              <li key={step.title} className="flex gap-3 rounded-xl border border-border bg-card/80 p-3 backdrop-blur-sm">
                <span className="relative flex size-9 shrink-0 items-center justify-center rounded-lg bg-secondary text-secondary-foreground">
                  <step.icon size={18} weight="duotone" aria-hidden />
                  {i < JOURNEY.length - 1 ? <span aria-hidden className="absolute top-full left-1/2 h-3.5 w-px bg-brand-500/25" /> : null}
                </span>
                <span>
                  <span className="block text-sm font-semibold text-strong">{step.title}</span>
                  <span className="block text-sm text-muted-foreground">{step.body}</span>
                </span>
              </li>
            ))}
          </ol>
        </div>
      </section>
      {open && me.rules ? <Activation me={me} rules={me.rules} termsHref={termsHref} onCancel={() => setOpen(false)} /> : null}
    </div>
  );
}

function Activation({ me, rules, termsHref, onCancel }: { me: Me; rules: Rules; termsHref: string; onCancel: () => void }) {
  const activate = useMutation(api.partners.activate);
  const { busy, error, run } = useRun();
  const [country, setCountry] = useState("US");
  const [agreed, setAgreed] = useState(false);
  const agreeId = useId();
  const outside = !rules.countries.includes(country);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const node = heading.current;
    if (!node) return;
    const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    node.scrollIntoView?.({ behavior: still ? "auto" : "smooth", block: "start" });
    node.focus({ preventScroll: true });
  }, []);
  return (
    <section className={cn(card, "p-5 sm:p-6")} aria-labelledby="activate-title">
      <BorderBeam size={120} duration={9} colorFrom="#6838ef" colorTo="#b39eff" />
      <h2 id="activate-title" ref={heading} tabIndex={-1} className="scroll-mt-20 font-heading text-lg tracking-tight text-strong outline-none">
        {me.customer ? <>Here&rsquo;s what &ldquo;Get my referral link&rdquo; turns on</> : <>Here&rsquo;s what applying turns on</>}
      </h2>
      <ul className="mt-4 grid gap-2.5 text-sm text-strong">
        <li className="flex gap-2.5">
          <CheckCircle size={18} weight="duotone" className="shrink-0 text-[#6838ef] dark:text-brand-300" aria-hidden />
          <span>
            A Selestial Partners profile for <strong>you personally</strong> ({me.name}, {me.email}), tied to this sign-in. It isn&rsquo;t shared with your company or teammates, and they can&rsquo;t see your earnings.
          </span>
        </li>
        <li className="flex gap-2.5">
          <CheckCircle size={18} weight="duotone" className="shrink-0 text-[#6838ef] dark:text-brand-300" aria-hidden />
          <span>{me.customer ? "Your own referral link, ready right away because you're a paying Selestial customer." : "An application to Selestial Partners. Your link opens once our team approves it."}</span>
        </li>
        <li className="flex gap-2.5">
          <CheckCircle size={18} weight="duotone" className="shrink-0 text-[#6838ef] dark:text-brand-300" aria-hidden />
          <span>
            {rewardSentence(rules)} Each commission is held {rules.holdDays} days, then paid on the {ordinal(rules.payoutDayOfMonth)} of the month once you have {money(rules.minimumPayoutCents)} or more available.
          </span>
        </li>
        <li className="flex gap-2.5">
          <CheckCircle size={18} weight="duotone" className="shrink-0 text-[#6838ef] dark:text-brand-300" aria-hidden />
          <span>No new subscription, no second sign-in, and nothing about your cleaning company changes.</span>
        </li>
      </ul>
      <div className="mt-5 grid gap-4 sm:grid-cols-[minmax(0,16rem)_1fr] sm:items-end">
        <label className="grid gap-1.5 text-sm">
          <span className="font-medium text-strong">Where you&rsquo;ll be paid</span>
          <select value={country} onChange={(e) => setCountry(e.target.value)} className="min-h-10 rounded-lg border border-field bg-card px-3 text-sm text-strong focus-visible:outline-2 focus-visible:outline-brand-500/30">
            <option value="US">United States</option>
            <option value="CA">Canada</option>
            <option value="GB">United Kingdom</option>
            <option value="AU">Australia</option>
            <option value="ZZ">Another country</option>
          </select>
        </label>
        {outside ? <p className="text-sm text-warning-foreground">Payouts are only available in the United States right now. You can still {me.customer ? "get a link" : "apply"}, but commissions can&rsquo;t be paid out until that changes.</p> : <span />}
      </div>
      <label htmlFor={agreeId} className="mt-5 flex items-start gap-2.5 text-sm text-strong">
        <input id={agreeId} type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} className="mt-0.5 size-4 accent-[#6838ef]" />
        <span>
          I agree to the{" "}
          <a href={termsHref} target="_blank" rel="noopener" className="font-medium text-brand-300 underline-offset-4 hover:underline">
            Selestial Partners program terms
          </a>{" "}
          (version {me.termsVersion}), including disclosing that I may earn a commission when I share my link.
        </span>
      </label>
      <FormError message={error} />
      <div className="mt-5 flex flex-wrap gap-2">
        <Button variant="gradient" disabled={!agreed || busy} onClick={() => void run(() => activate({ acceptTerms: me.termsVersion, country }))}>
          {busy ? "Activating…" : me.customer ? "Activate and get my link" : "Apply"}
        </Button>
        <Button variant="ghost" onClick={onCancel} disabled={busy}>
          Not now
        </Button>
      </div>
    </section>
  );
}

function ordinal(n: number): string {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return `${n}${s[(v - 20) % 10] ?? s[v] ?? s[0]}`;
}

// ── Partner ─────────────────────────────────────────────────────────────────────────────────────

function PartnerView({ me, partner, overview, linkOrigin, termsHref, portalHref }: { me: Me; partner: NonNullable<Me["partner"]>; overview: Overview | null | undefined; linkOrigin: string | null; termsHref: string; portalHref: string }) {
  const browserOrigin = useSyncExternalStore(
    () => () => {},
    () => window.location.origin,
    () => "",
  );
  const link = `${linkOrigin ?? browserOrigin}/r/${partner.code}`;
  const active = partner.status === "active";
  return (
    <div className="grid gap-4">
      <PayoutReturn />
      <StatusNotice partner={partner} />
      {active ? <LinkCard link={link} rules={me.rules} firstName={me.name.split(/\s+/)[0] ?? ""} /> : null}
      {overview === undefined ? (
        <Loading />
      ) : overview ? (
        <>
          <Earnings overview={overview} />
          <div className="grid gap-4 lg:grid-cols-[1.35fr_1fr]">
            <Referrals overview={overview} />
            <Payouts me={me} partner={partner} overview={overview} />
          </div>
          <PayoutHistory overview={overview} />
        </>
      ) : null}
      <Details rules={me.rules} termsHref={termsHref} portalHref={portalHref} />
    </div>
  );
}

function StatusNotice({ partner }: { partner: NonNullable<Me["partner"]> }) {
  if (partner.status === "active" && !partner.held) return null;
  const words =
    partner.status === "applied"
      ? "Your partner application is with the Selestial team. Your referral link opens here as soon as it's approved; you'll get an email too."
      : partner.status === "changes_requested"
        ? `The Selestial team asked for a change before approving your application: ${partner.statusNote ?? ""} Update it on the partner portal.`
        : partner.status === "rejected"
          ? `This partner application wasn't approved. ${partner.statusNote ?? ""}`
          : partner.status === "suspended"
            ? "Your partner account is paused while our team reviews it. Anything you've already earned is kept."
            : "Payouts are on hold for your partner account while our team reviews it. Your earnings are kept.";
  return (
    <p role="status" className="flex items-start gap-2.5 rounded-2xl border border-warning/40 bg-warning/[0.07] px-4 py-3 text-sm text-strong">
      {partner.status === "applied" ? <HourglassMedium size={18} weight="duotone" className="mt-0.5 shrink-0 text-warning-foreground" aria-hidden /> : <Warning size={18} weight="duotone" className="mt-0.5 shrink-0 text-warning-foreground" aria-hidden />}
      <span>{words}</span>
    </p>
  );
}

function useCopy() {
  const [copied, setCopied] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => (timer.current ? clearTimeout(timer.current) : undefined), []);
  return {
    copied,
    async copy(key: string, value: string) {
      try {
        await navigator.clipboard.writeText(value);
        setCopied(key);
      } catch {
        setCopied(`${key}:failed`);
      }
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(null), 2500);
    },
  };
}

function messageFor(channel: "email" | "sms", name: string, link: string): string {
  const who = name.trim() || "there";
  return channel === "sms"
    ? `Hey ${who}, I'm using Selestial to help run my cleaning business. Thought it might help yours too: ${link} (I may earn a commission if you subscribe.)`
    : `Hi ${who},\n\nI've been using Selestial, an AI team for cleaning businesses that helps with sales follow-up, booking, scheduling and hiring. Thought it might be useful for yours too:\n\n${link}\n\nFull disclosure: I may earn a commission if you subscribe.\n\n`;
}

function LinkCard({ link, rules, firstName }: { link: string; rules: Rules | null; firstName: string }) {
  const { copied, copy } = useCopy();
  const [qr, setQr] = useState<string | null>(null);
  const [showQr, setShowQr] = useState(false);
  const [channel, setChannel] = useState<"email" | "sms">("email");
  const [recipient, setRecipient] = useState("");
  const [edited, setEdited] = useState<string | null>(null);
  const draft = edited ?? messageFor(channel, recipient, link);
  const canShare = useSyncExternalStore(
    () => () => {},
    () => typeof navigator.share === "function",
    () => false,
  );

  useEffect(() => {
    if (!showQr || qr) return;
    let live = true;
    QRCode.toDataURL(link, { margin: 1, width: 360, color: { dark: "#211a35", light: "#ffffff" } })
      .then((url) => live && setQr(url))
      .catch(() => live && setQr(""));
    return () => {
      live = false;
    };
  }, [showQr, qr, link]);

  const subject = "Thought Selestial might help your cleaning business";
  const mailto = `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(draft)}`;
  const sms = `sms:?&body=${encodeURIComponent(draft)}`;

  return (
    <section className={cn(card, "p-5 sm:p-6")} aria-labelledby="link-title">
      <div aria-hidden className="pointer-events-none absolute -top-28 -left-16 size-72 rounded-full bg-brand-500/10 blur-3xl" />
      <BorderBeam size={140} duration={10} colorFrom="#6838ef" colorTo="#b39eff" />
      <div className="relative">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className={eyebrow}>Your referral link</p>
            <h2 id="link-title" className="mt-1 font-heading text-lg tracking-tight text-strong">
              {firstName ? `${firstName}, share this with owners you know` : "Share this with owners you know"}
            </h2>
          </div>
          {rules ? (
            <p className="max-w-sm rounded-xl bg-brand-subtle px-3 py-2 text-xs leading-relaxed text-[#3f1d9e] dark:text-brand-200">
              <strong className="font-semibold">{pct(rules.rateBps)}</strong> of their first {rules.paidInvoices} paid plan invoices.
            </p>
          ) : null}
        </div>

        <div className="mt-4 flex flex-col gap-2 sm:flex-row">
          <div className="flex min-w-0 flex-1 items-center gap-2 rounded-xl border border-brand-500/25 bg-[#faf9ff] dark:bg-surface-canvas px-3.5 py-2.5">
            <span className="min-w-0 flex-1 truncate font-mono text-sm text-strong" title={link}>
              {link.replace(/^https?:\/\//, "")}
            </span>
          </div>
          <div className="flex gap-2">
            <Button variant="gradient" onClick={() => void copy("link", link)} className="flex-1 sm:flex-none">
              {copied === "link" ? <CheckCircle size={16} weight="bold" aria-hidden /> : <Copy size={16} aria-hidden />}
              {copied === "link" ? "Copied" : "Copy link"}
            </Button>
            {canShare ? (
              <Button variant="outline" onClick={() => void navigator.share({ title: "Selestial", text: messageFor("sms", "", link).replace(` ${link}`, ""), url: link }).catch(() => undefined)}>
                <ShareNetwork size={16} aria-hidden /> Share
              </Button>
            ) : null}
            <Button variant="outline" aria-expanded={showQr} aria-controls="referral-qr" onClick={() => setShowQr((v) => !v)}>
              <QrCode size={16} aria-hidden /> <span className="sr-only sm:not-sr-only">QR code</span>
            </Button>
          </div>
        </div>
        <p aria-live="polite" className="sr-only">
          {copied === "link" ? "Referral link copied" : copied === "message" ? "Message copied" : copied?.endsWith(":failed") ? "Couldn't copy. Select the text and copy it yourself." : ""}
        </p>
        {copied?.endsWith(":failed") ? <p className="mt-2 text-sm text-warning-foreground">Your browser didn&rsquo;t allow copying. Select the text and copy it yourself.</p> : null}

        {showQr ? (
          <div id="referral-qr" className="mt-4 flex flex-wrap items-center gap-4 rounded-xl border border-border bg-card p-4">
            {qr ? (
              // eslint-disable-next-line @next/next/no-img-element -- a generated data URL, not a remote image
              <img src={qr} alt="QR code for your referral link" width={144} height={144} className="rounded-lg border border-border" />
            ) : qr === "" ? (
              <p className="text-sm text-muted-foreground">The QR code couldn&rsquo;t be made. Your link above still works.</p>
            ) : (
              <Skeleton className="size-36 rounded-lg" />
            )}
            <div className="grid gap-2 text-sm text-muted-foreground">
              <p>Show it at an event or print it on a flyer. It opens the same link.</p>
              {qr ? (
                <a href={qr} download="selestial-referral-qr.png" className="font-medium text-brand-300 hover:underline">
                  Download PNG
                </a>
              ) : null}
            </div>
          </div>
        ) : null}

        <div className="mt-5 rounded-xl border border-border bg-[#fbfbfe] dark:bg-surface-canvas p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-semibold text-strong">Ready-to-send message</p>
            <div role="tablist" aria-label="Message channel" className={trayGroup}>
              {(["email", "sms"] as const).map((c) => (
                <button
                  key={c}
                  role="tab"
                  aria-selected={channel === c}
                  type="button"
                  onClick={() => {
                    setChannel(c);
                    setEdited(null);
                  }}
                  className={cn("inline-flex items-center gap-1.5 rounded-[var(--tray-item-radius,calc(var(--radius)*0.8))] px-2.5 py-1 text-xs font-medium", channel === c ? trayOn : "text-muted-foreground hover:text-strong")}
                >
                  {c === "email" ? <EnvelopeSimple size={14} aria-hidden /> : <ChatText size={14} aria-hidden />}
                  {c === "email" ? "Email" : "Text"}
                </button>
              ))}
            </div>
          </div>
          <label className="mt-3 grid gap-1 text-xs text-muted-foreground">
            Their first name (optional)
            <input
              value={recipient}
              onChange={(e) => {
                setRecipient(e.target.value.slice(0, 40));
                setEdited(null);
              }}
              placeholder="Jamie"
              className="min-h-9 max-w-xs rounded-lg border border-field bg-(--field-bg) px-3 text-base sm:text-sm text-strong placeholder:text-placeholder"
            />
          </label>
          <label className="mt-3 grid gap-1 text-xs text-muted-foreground">
            Message (edit anything before sending)
            <textarea value={draft} onChange={(e) => setEdited(e.target.value)} rows={channel === "sms" ? 3 : 7} className="rounded-lg border border-field bg-(--field-bg) px-3 py-2 text-base sm:text-sm leading-relaxed text-strong placeholder:text-placeholder" />
          </label>
          {!draft.includes(link) ? <p className="mt-1.5 text-xs text-warning-foreground">Your link isn&rsquo;t in the message any more.</p> : null}
          <div className="mt-3 flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => void copy("message", draft)}>
              {copied === "message" ? <CheckCircle size={14} weight="bold" aria-hidden /> : <Copy size={14} aria-hidden />} {copied === "message" ? "Copied" : "Copy message"}
            </Button>
            <a href={channel === "email" ? mailto : sms} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-card px-3 text-sm font-medium text-strong hover:bg-muted/50">
              {channel === "email" ? <EnvelopeSimple size={14} aria-hidden /> : <ChatText size={14} aria-hidden />} {channel === "email" ? "Open in my email" : "Open in my messages"}
            </a>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">Selestial never sends this for you or reads your contacts. Keep the commission disclosure in anything you send.</p>
        </div>
      </div>
    </section>
  );
}

function Earnings({ overview }: { overview: Overview }) {
  const t = overview.totals;
  const rows = [
    { label: "Pending", value: t.pendingCents, hint: `In the ${overview.rules.holdDays}-day holding period`, icon: HourglassMedium },
    { label: "Available", value: t.availableCents, hint: overview.rules.published ? `Next payout ${dayUtc(overview.nextPayoutAt)}` : "Payable once terms are published", icon: CheckCircle },
    { label: "Processing", value: t.processingCents, hint: "In a payout being sent", icon: Clock },
    { label: "Paid", value: t.paidCents, hint: "Sent to your Stripe account", icon: Bank },
  ];
  return (
    <section aria-labelledby="earnings-title">
      <h2 id="earnings-title" className="sr-only">
        Earnings
      </h2>
      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {rows.map((row) => (
          <div key={row.label} className={cn(card, "p-4")}>
            <dt className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              <row.icon size={14} weight="duotone" className="text-[#6838ef] dark:text-brand-300" aria-hidden /> {row.label}
            </dt>
            <dd className={cn("mt-1.5 font-heading text-2xl tracking-tight tabular-nums", row.value < 0 ? "text-destructive-foreground" : "text-strong")}>{money(row.value)}</dd>
            <dd className="mt-0.5 text-xs text-muted-foreground">{row.hint}</dd>
          </div>
        ))}
      </dl>
      {t.availableCents < 0 ? <p className="mt-2 text-sm text-muted-foreground">A refund or chargeback came after a payout, so it&rsquo;s taken from future earnings. Nothing is ever taken from your bank account.</p> : null}
    </section>
  );
}

type Stage = { key: string; label: string; state: "done" | "now" | "next" };

/** A referral's real progress, from its verified status and its commissions. Nothing here is projected. */
export function referralStages(referral: Overview["referrals"][number], commissions: Overview["commissions"]): { stages: Stage[]; summary: string; tone: "brand" | "success" | "muted" } {
  const mine = commissions.filter((c) => c.referralId === referral.id);
  if (referral.status === "ineligible") return { stages: [], summary: referral.ineligibleReason ?? "This business isn't eligible for a commission.", tone: "muted" };
  const paid = mine.some((c) => c.state === "transferred" || c.state === "paid");
  const available = mine.some((c) => c.state === "available" || c.state === "reserved" || c.state === "processing");
  const holding = mine.some((c) => c.state === "pending");
  const subscribed = mine.length > 0 || referral.status === "subscribed" || referral.status === "complete";
  const stage = paid ? 5 : available ? 3 : holding ? 2 : subscribed ? 2 : 1;
  const labels = ["Joined Selestial", "Subscribed", "Holding period", "Reward available", "Paid"];
  const stages = labels.map((label, i) => ({ key: label, label, state: (i < stage ? "done" : i === stage ? "now" : "next") as Stage["state"] }));
  const summary = paid
    ? "Commission paid. Any further eligible invoices will show here as they're paid."
    : available
      ? "Their commission finished its holding period and is ready for the next payout."
      : holding
        ? "Your referral subscribed. Their commission is completing its holding period."
        : subscribed
          ? "They subscribed. Commission is recorded once their first plan invoice is paid."
          : "They created a Selestial account through your link. Commission starts with their first paid plan invoice.";
  return { stages, summary, tone: paid || available ? "success" : "brand" };
}

function Referrals({ overview }: { overview: Overview }) {
  const [all, setAll] = useState(false);
  const rows = all ? overview.referrals : overview.referrals.slice(0, 6);
  return (
    <section className={cn(card, "p-5")} aria-labelledby="referrals-title">
      <div className="flex items-center justify-between gap-2">
        <h2 id="referrals-title" className="font-heading text-base tracking-tight text-strong">
          Your referrals
        </h2>
        <span className="text-xs text-muted-foreground">{overview.referrals.length} total</span>
      </div>
      {overview.referrals.length === 0 ? (
        <div className="mt-4 rounded-xl border border-dashed border-border px-4 py-8 text-center">
          <UserCirclePlus size={28} weight="duotone" className="mx-auto text-[#6838ef] dark:text-brand-300" aria-hidden />
          <p className="mt-2 text-sm font-medium text-strong">No referrals yet</p>
          <p className="mx-auto mt-1 max-w-xs text-sm text-muted-foreground">A business appears here once it creates a Selestial account through your link. Clicks and copies aren&rsquo;t counted.</p>
        </div>
      ) : (
        <ul className="mt-4 grid gap-3">
          {rows.map((r) => {
            const { stages, summary, tone } = referralStages(r, overview.commissions);
            const earned = overview.commissions.filter((c) => c.referralId === r.id).reduce((s, c) => s + c.cents - c.reversedCents, 0);
            return (
              <li key={r.id} className="rounded-xl border border-border p-3.5">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="text-sm font-semibold text-strong">{r.label}</p>
                  <p className="text-xs text-muted-foreground">
                    Joined {day(r.lockedAt)}
                    {earned > 0 ? <span className="ml-2 font-medium text-strong tabular-nums">{money(earned)} earned</span> : null}
                  </p>
                </div>
                {stages.length > 0 ? (
                  <ol className="mt-3 grid grid-cols-5 gap-1" aria-label={`Progress for ${r.label}`}>
                    {stages.map((s) => (
                      <li key={s.key} aria-current={s.state === "now" ? "step" : undefined} className="min-w-0">
                        <span className={cn("block h-1.5 rounded-full", s.state === "done" ? "bg-[#6838ef]" : s.state === "now" ? "bg-[linear-gradient(90deg,#6838ef,#b39eff)] motion-safe:animate-pulse" : "bg-muted")} />
                        <span className={cn("mt-1 hidden truncate text-2xs sm:block", s.state === "next" ? "text-muted-foreground" : "font-medium text-strong")}>{s.label}</span>
                        <span className="sr-only">{s.state === "done" ? "done" : s.state === "now" ? "current" : "not yet"}</span>
                      </li>
                    ))}
                  </ol>
                ) : null}
                <p className={cn("mt-2 flex items-start gap-1.5 text-xs leading-relaxed", tone === "success" ? "text-success-foreground" : tone === "muted" ? "text-muted-foreground" : "text-[#3f1d9e] dark:text-brand-200")}>
                  {tone === "muted" ? <X size={13} className="mt-0.5 shrink-0" aria-hidden /> : <Sparkle size={13} weight="duotone" className="mt-0.5 shrink-0" aria-hidden />}
                  {summary}
                </p>
              </li>
            );
          })}
        </ul>
      )}
      {overview.referrals.length > 6 ? (
        <button type="button" onClick={() => setAll((v) => !v)} className="mt-3 text-sm font-medium text-brand-300 hover:underline">
          {all ? "Show fewer" : `Show all ${overview.referrals.length}`}
        </button>
      ) : null}
    </section>
  );
}

type Readiness = { key: "setup" | "pending" | "action" | "ready" | "unavailable"; title: string; body: string; action: string | null };

export function payoutReadiness(partner: NonNullable<Me["partner"]>, rules: Rules | null): Readiness {
  if (!rules) return { key: "unavailable", title: "Not open yet", body: "Payouts open once the program terms are published.", action: null };
  if (!rules.countries.includes(partner.country)) return { key: "unavailable", title: "Not available in your country", body: "Payouts are only available to partners in the United States right now. Your earnings are still recorded.", action: null };
  if (partner.status !== "active") return { key: "unavailable", title: "Opens when you're approved", body: "Payout setup opens once your partner account is active.", action: null };
  if (partner.payoutProblem) return { key: "action", title: "Action needed", body: partner.payoutProblem, action: "Update payout details" };
  if (partner.payoutsEnabled) return { key: "ready", title: "Ready", body: partner.approvedForPayout ? "Stripe has confirmed your payout details." : "Stripe has confirmed your payout details. Your first payout also gets a one-time review by the Selestial team.", action: "Update payout details" };
  if (partner.hasPayoutAccount) return { key: "pending", title: partner.payoutDetailsSubmitted ? "Verification pending" : "Finish setup", body: partner.payoutDetailsSubmitted ? "Stripe is checking your details. This usually takes a few minutes, occasionally a few days." : "You started payout setup with Stripe but didn't finish it.", action: partner.payoutDetailsSubmitted ? null : "Continue setup" };
  return { key: "setup", title: "Setup required", body: "You can earn commissions before setting this up. Add your bank details with Stripe when you're ready to be paid.", action: "Set up payouts" };
}

function Payouts({ me, partner, overview }: { me: Me; partner: NonNullable<Me["partner"]>; overview: Overview }) {
  const start = useAction(api.partners.startPayoutSetup);
  const { busy, error, run } = useRun();
  const r = payoutReadiness(partner, me.rules);
  const Icon = r.key === "ready" ? ShieldCheck : r.key === "action" ? Warning : r.key === "pending" ? HourglassMedium : Bank;
  return (
    <section className={cn(card, "p-5")} aria-labelledby="payouts-title">
      <h2 id="payouts-title" className="font-heading text-base tracking-tight text-strong">
        Cash payouts
      </h2>
      <div className={cn("mt-4 flex items-start gap-3 rounded-xl p-3.5", r.key === "ready" ? "bg-success/[0.08]" : r.key === "action" ? "bg-warning/[0.09]" : "bg-brand-subtle")}>
        <span className={cn("flex size-9 shrink-0 items-center justify-center rounded-lg bg-card", r.key === "ready" ? "text-success-foreground" : r.key === "action" ? "text-warning-foreground" : "text-brand-300")}>
          <Icon size={18} weight="duotone" aria-hidden />
        </span>
        <div className="min-w-0">
          <p className="text-sm font-semibold text-strong">{r.title}</p>
          <p className="mt-0.5 text-sm text-muted-foreground">{r.body}</p>
        </div>
      </div>
      {me.rules ? (
        <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
          <div>
            <dt className="text-xs text-muted-foreground">Schedule</dt>
            <dd className="font-medium text-strong">Monthly, on the {ordinal(me.rules.payoutDayOfMonth)}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Minimum</dt>
            <dd className="font-medium text-strong">{money(me.rules.minimumPayoutCents)} available</dd>
          </div>
        </dl>
      ) : null}
      {overview.payoutBlocked && r.key === "ready" && overview.totals.availableCents > 0 ? <p className="mt-3 text-xs text-muted-foreground">Not in the next payout yet: {overview.payoutBlocked}</p> : null}
      <FormError message={error} />
      {r.action ? (
        <Button
          className="mt-4 w-full"
          variant={r.key === "ready" ? "outline" : "default"}
          disabled={busy}
          onClick={() =>
            void run(async () => {
              const url = await start({ returnTo: "app" });
              window.location.assign(url);
            })
          }
        >
          {busy ? "Opening Stripe…" : r.action} {busy ? null : <ArrowSquareOut size={15} aria-hidden />}
        </Button>
      ) : null}
      {r.action ? <p className="mt-2 text-center text-xs text-muted-foreground">Bank and tax details are entered with Stripe, never stored by Selestial.</p> : null}
    </section>
  );
}

/** Stripe returns people to ?payout=return (check the account now) or ?payout=refresh (the link expired: open a new one). */
function PayoutReturn() {
  const params = useSearchParams();
  const router = useRouter();
  const mode = params?.get("payout");
  const refresh = useAction(api.partners.refreshPayoutStatus);
  const start = useAction(api.partners.startPayoutSetup);
  const [note, setNote] = useState<string | null>(null);
  const done = useRef(false);
  useEffect(() => {
    if (done.current || (mode !== "return" && mode !== "refresh")) return;
    done.current = true;
    const work =
      mode === "return"
        ? refresh({}).then((r) => setNote(r.payoutsEnabled ? "Stripe confirmed your payout details." : r.problem ?? (r.detailsSubmitted ? "Stripe is verifying your details. This page updates when it's done." : "Payout setup isn't finished yet. You can continue any time.")))
        : start({ returnTo: "app" }).then((url) => window.location.assign(url));
    work.catch(() => setNote("We couldn't check with Stripe just now. Your status will update shortly.")).finally(() => router.replace("/app/referrals"));
  }, [mode, refresh, start, router]);
  if (!note && mode !== "return" && mode !== "refresh") return null;
  return (
    <p role="status" className="flex items-center gap-2 rounded-2xl border border-brand-500/20 bg-brand-subtle px-4 py-3 text-sm text-strong">
      <ShieldCheck size={18} weight="duotone" className="shrink-0 text-[#6838ef] dark:text-brand-300" aria-hidden />
      {note ?? (mode === "refresh" ? "Reopening Stripe…" : "Checking with Stripe…")}
    </p>
  );
}

const PAYOUT_WORDS: Record<string, { label: string; tone: string }> = {
  reserved: { label: "Scheduled", tone: "text-secondary-foreground bg-secondary" },
  processing: { label: "Processing", tone: "text-secondary-foreground bg-secondary" },
  transferred: { label: "Sent to Stripe", tone: "text-success-foreground bg-success/10" },
  paid: { label: "Paid to bank", tone: "text-success-foreground bg-success/10" },
  failed: { label: "Failed", tone: "text-warning-foreground bg-warning/10" },
  returned: { label: "Returned", tone: "text-warning-foreground bg-warning/10" },
};

function PayoutHistory({ overview }: { overview: Overview }) {
  if (overview.payouts.length === 0) return null;
  return (
    <section className={cn(card, "p-5")} aria-labelledby="history-title">
      <h2 id="history-title" className="font-heading text-base tracking-tight text-strong">
        Payout history
      </h2>
      <ul className="mt-3 divide-y divide-border">
        {overview.payouts.map((p) => {
          const words = PAYOUT_WORDS[p.status] ?? { label: p.status, tone: "bg-muted" };
          return (
            <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
              <span className="text-muted-foreground">{day(p.createdAt)}</span>
              <span className="font-medium text-strong tabular-nums">{money(p.cents)}</span>
              <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", words.tone)}>{words.label}</span>
              {p.problem ? <span className="w-full text-xs text-muted-foreground">{p.problem}</span> : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Details({ rules, termsHref, portalHref }: { rules: Rules | null; termsHref: string; portalHref: string }) {
  const items = rules
    ? [
        { q: "What earns a commission?", a: `${rewardSentence(rules)} Credit and messaging top-ups don't earn commission, and neither does your own subscription.` },
        { q: "Who counts as my referral?", a: `A business that creates its Selestial account within ${rules.attributionDays} days of last opening your link. If they opened someone else's link more recently, theirs counts. Existing Selestial customers don't qualify.` },
        { q: "When is it paid?", a: `Each commission is held ${rules.holdDays} days in case of a refund, then becomes available. Available balances of ${money(rules.minimumPayoutCents)} or more are paid on the ${ordinal(rules.payoutDayOfMonth)} of each month; smaller balances roll over.` },
        { q: "What if they get a refund or chargeback?", a: "The matching share of the commission is reversed. If it was already paid, it's taken from future earnings, never from your bank account." },
        { q: "Is this tied to my company?", a: "No. Your partner account belongs to you personally. Teammates can't see it, and it stays yours if you leave the company or the company cancels." },
      ]
    : [{ q: "When does Refer & earn open?", a: "When Selestial publishes the program terms. Until then no commission rate is offered." }];
  return (
    <section className={cn(card, "p-5")} aria-labelledby="details-title">
      <h2 id="details-title" className="font-heading text-base tracking-tight text-strong">
        How it works
      </h2>
      <div className="mt-2 divide-y divide-border">
        {items.map((item) => (
          <details key={item.q} className="group py-3">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-sm font-medium text-strong marker:hidden">
              {item.q}
              <CaretDown size={14} className="shrink-0 transition-transform group-open:rotate-180" aria-hidden />
            </summary>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{item.a}</p>
          </details>
        ))}
      </div>
      <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm">
        <a href={termsHref} target="_blank" rel="noopener" className="font-medium text-brand-300 hover:underline">
          Program terms
        </a>
        <a href={portalHref} className="font-medium text-brand-300 hover:underline">
          Open the full partner portal
        </a>
      </p>
    </section>
  );
}
