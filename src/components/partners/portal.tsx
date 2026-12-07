"use client";

/**
 * The Selestial Partners portal. Every figure comes from convex/partners.ts, which computes it from the ledger
 * (convex/lib/partners/rules.ts); nothing here adds, estimates or rounds money beyond formatting.
 * Partner access is its own record: no company workspace, no staff access.
 */
import { Logo } from "@/components/brand/logo";
import { ArrowSquareOut, CheckCircle, Clock, Copy, CurrencyDollar, Gear, House, Info, Lifebuoy, Link as LinkIcon, ListChecks, Megaphone, SignOut, Wallet, WarningCircle } from "@phosphor-icons/react";
import { useClerk } from "@clerk/nextjs";
import { useAction, useConvexAuth, useMutation, useQuery } from "convex/react";
import { ConvexError } from "convex/values";
import NextLink from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";

import { clerkPublishableKey, convexUrl } from "@/lib/app/config";
import { AUTH, withNext } from "@/lib/auth/routes";
import { DESTINATION_OPTIONS, money, payoutDay } from "@/lib/partners/content";
import { RULES_V1 } from "../../../convex/lib/partners/rules";

import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";

const BASE = "/partners";
const href = (path: string) => `${BASE}${path}`;

function errorText(error: unknown): string {
  if (error instanceof ConvexError && typeof (error.data as { message?: unknown })?.message === "string") return (error.data as { message: string }).message;
  return "Something went wrong. Try again.";
}

function date(ms: number): string {
  return new Date(ms).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

// ── Shell ────────────────────────────────────────────────────────────────────────────────────────

const NAV = [
  { path: "/dashboard", label: "Overview", icon: House },
  { path: "/referrals", label: "Referrals", icon: ListChecks },
  { path: "/earnings", label: "Earnings & payouts", icon: Wallet },
  { path: "/resources", label: "Resources", icon: Megaphone },
] as const;

/** Sends a signed-out visitor to sign in, and anyone without a partner record to join. */
export function PartnerShell(props: { children: React.ReactNode; needsPartner?: boolean }) {
  // Without sign-in and the backend (a build with no keys) there is no portal to show, and no provider for its hooks.
  if (!clerkPublishableKey() || !convexUrl()) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#f8f9fc] p-6 text-center text-sm text-[#5b5472]">
        The partner portal isn&rsquo;t available on this deployment yet.
      </div>
    );
  }
  return <SignedInShell {...props} />;
}

function SignedInShell({ children, needsPartner = true }: { children: React.ReactNode; needsPartner?: boolean }) {
  const { isLoading, isAuthenticated } = useConvexAuth();
  const router = useRouter();
  const pathname = usePathname();
  const me = useQuery(api.partners.me, isAuthenticated ? {} : "skip");
  const clerk = useClerk();

  useEffect(() => {
    if (!isLoading && !isAuthenticated) window.location.assign(withNext(AUTH.signup, pathname ?? href("/dashboard")));
  }, [isLoading, isAuthenticated, pathname]);
  useEffect(() => {
    if (!me) return;
    if (needsPartner && !me.partner) router.replace(href("/onboarding"));
    else if (needsPartner && me.partner && me.partner.status !== "active" && !pathname?.endsWith("/application") && !pathname?.endsWith("/settings") && !pathname?.endsWith("/onboarding")) router.replace(href("/application"));
  }, [me, needsPartner, pathname, router]);

  if (isLoading || !isAuthenticated || me === undefined) return <Loading />;
  const active = me.partner?.status === "active";
  return (
    <div className="min-h-screen bg-[#f8f9fc] text-[#211a35]">
      <header className="border-b border-[#ece8f7] bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3">
          <NextLink href={href(active ? "/dashboard" : "")} className="flex items-center gap-2.5" aria-label="Selestial Partners">
            <Logo />
            <span className="rounded-full border border-[#d9cffd] bg-[#faf9ff] px-2 py-0.5 text-xs font-semibold text-[#5126c7]">Partners</span>
          </NextLink>
          <div className="flex items-center gap-1 text-sm">
            <NextLink href={href("/help")} className="rounded-lg p-2 text-[#5b5472] hover:bg-[#f8f9fc]" aria-label="Help">
              <Lifebuoy size={18} />
            </NextLink>
            {me.partner ? (
              <NextLink href={href("/settings")} className="rounded-lg p-2 text-[#5b5472] hover:bg-[#f8f9fc]" aria-label="Settings">
                <Gear size={18} />
              </NextLink>
            ) : null}
            <button type="button" onClick={() => void clerk.signOut({ redirectUrl: href("") })} className="rounded-lg p-2 text-[#5b5472] hover:bg-[#f8f9fc]" aria-label="Sign out">
              <SignOut size={18} />
            </button>
          </div>
        </div>
        {active ? (
          <nav aria-label="Partner portal" className="mx-auto flex max-w-6xl gap-1 overflow-x-auto px-4">
            {NAV.map((item) => {
              const current = pathname?.endsWith(item.path) || (item.path === "/earnings" && pathname?.includes("/payouts"));
              return (
                <NextLink key={item.path} href={href(item.path)} aria-current={current ? "page" : undefined} className={`flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-2.5 text-sm font-medium ${current ? "border-[#6838ef] text-[#5126c7]" : "border-transparent text-[#5b5472] hover:text-[#211a35]"}`}>
                  <item.icon size={16} /> {item.label}
                </NextLink>
              );
            })}
          </nav>
        ) : null}
      </header>
      <main className="mx-auto max-w-6xl px-4 py-8">{children}</main>
    </div>
  );
}

function Loading() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-[#f8f9fc]" role="status" aria-live="polite">
      <span className="size-6 animate-spin rounded-full border-2 border-[#eee8ff] border-t-[#6838ef]" />
      <span className="sr-only">Loading</span>
    </div>
  );
}

function Panel({ title, children, action }: { title?: string; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <section className="rounded-2xl border border-[#ece8f7] bg-white p-5 shadow-[0_1px_2px_rgba(33,26,53,0.04)]">
      {title ? (
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 className="font-semibold">{title}</h2>
          {action}
        </div>
      ) : null}
      {children}
    </section>
  );
}

function Banner({ tone, children }: { tone: "info" | "warning" | "success"; children: React.ReactNode }) {
  const styles = { info: "border-[#e4ddfb] bg-[#eee8ff] text-[#3f1d9e]", warning: "border-amber-200 bg-amber-50 text-amber-900", success: "border-emerald-200 bg-emerald-50 text-emerald-900" }[tone];
  const Icon = tone === "warning" ? WarningCircle : tone === "success" ? CheckCircle : Info;
  return (
    <div className={`flex items-start gap-2 rounded-xl border px-4 py-3 text-sm ${styles}`} role={tone === "warning" ? "alert" : "status"}>
      <Icon size={18} className="mt-0.5 shrink-0" /> <div>{children}</div>
    </div>
  );
}

const button = "inline-flex items-center justify-center gap-2 rounded-lg bg-[#6838ef] px-4 py-2 text-sm font-medium text-white hover:bg-[#5126c7] disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef]";
const quiet = "inline-flex items-center justify-center gap-2 rounded-lg border border-[#e4ddfb] bg-white px-3 py-2 text-sm font-medium text-[#3f1d9e] hover:bg-[#f8f9fc] disabled:opacity-60";
const field = "mt-1 w-full rounded-lg border border-[#ddd6f3] bg-white px-3 py-2 text-sm outline-none focus:border-[#6838ef] focus:ring-2 focus:ring-[#eee8ff]";

// ── Onboarding ───────────────────────────────────────────────────────────────────────────────────

const CHANNELS = [
  { key: "email", label: "Email" },
  { key: "social", label: "Social media" },
  { key: "community", label: "Communities or groups" },
  { key: "website", label: "Website or blog" },
  { key: "events", label: "Events" },
  { key: "consulting", label: "Consulting or coaching" },
  { key: "other", label: "Other" },
] as const;
type Channel = (typeof CHANNELS)[number]["key"];

export function OnboardingPage() {
  const me = useQuery(api.partners.me, {});
  if (!me) return <Loading />;
  return <OnboardingForm me={me} />;
}

function OnboardingForm({ me }: { me: NonNullable<ReturnType<typeof useQuery<typeof api.partners.me>>> }) {
  const join = useMutation(api.partners.join);
  const update = useMutation(api.partners.updateProfile);
  const router = useRouter();
  const existing = me.partner;
  const [form, setForm] = useState(() =>
    existing
      ? { name: existing.name, kind: existing.kind, publicName: existing.publicName ?? "", website: existing.website ?? "", audience: existing.audience ?? "", country: existing.country, channels: existing.channels as Channel[], agree: true }
      : { name: me.name, kind: "individual" as "individual" | "business", publicName: "", website: "", audience: "", country: "US", channels: [] as Channel[], agree: false },
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (existing && existing.status !== "changes_requested" && existing.status !== "applied") {
    return (
      <Panel>
        <p>Your partner profile is set up.</p>
        <NextLink className={`${button} mt-4`} href={href("/dashboard")}>
          Go to your dashboard
        </NextLink>
      </Panel>
    );
  }

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const profile = { name: form.name, kind: form.kind, publicName: form.publicName || undefined, website: form.website || undefined, audience: form.audience || undefined, country: form.country, channels: form.channels };
    try {
      if (existing) await update(profile);
      else await join({ ...profile, acceptTerms: me.termsVersion });
      router.replace(href(me.customer ? "/dashboard" : "/application"));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-xl">
      <h1 className="text-2xl font-semibold">{existing ? "Update your application" : "Join Selestial Partners"}</h1>
      <p className="mt-2 text-sm text-[#5b5472]">{me.customer ? "You're a Selestial customer, so your link is ready as soon as you finish." : "A few details so our team can review your application. It takes about two minutes."}</p>
      {!me.emailVerified ? <div className="mt-4"><Banner tone="warning">Confirm your email address before joining.</Banner></div> : null}
      <form onSubmit={submit} className="mt-6 grid gap-5 rounded-2xl border border-[#ece8f7] bg-white p-5">
        <fieldset className="grid gap-2">
          <legend className="text-sm font-medium">Joining as</legend>
          <div className="flex gap-2">
            {(["individual", "business"] as const).map((kind) => (
              <label key={kind} className={`flex flex-1 cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm ${form.kind === kind ? "border-[#6838ef] bg-[#eee8ff]" : "border-[#ddd6f3]"}`}>
                <input type="radio" name="kind" value={kind} checked={form.kind === kind} onChange={() => setForm({ ...form, kind })} className="accent-[#6838ef]" />
                {kind === "individual" ? "An individual" : "A business"}
              </label>
            ))}
          </div>
        </fieldset>
        <label className="text-sm font-medium">
          Your name
          <input className={field} required maxLength={120} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} autoComplete="name" />
        </label>
        <label className="text-sm font-medium">
          {form.kind === "business" ? "Business name" : "Public name or brand (optional)"}
          <input className={field} required={form.kind === "business"} maxLength={120} value={form.publicName} onChange={(e) => setForm({ ...form, publicName: e.target.value })} />
        </label>
        <label className="text-sm font-medium">
          Website or main profile (optional)
          <input className={field} maxLength={300} value={form.website} onChange={(e) => setForm({ ...form, website: e.target.value })} placeholder="example.com" inputMode="url" />
        </label>
        <label className="text-sm font-medium">
          Country
          <select className={field} value={form.country} onChange={(e) => setForm({ ...form, country: e.target.value })}>
            <option value="US">United States</option>
            <option value="CA">Canada</option>
            <option value="GB">United Kingdom</option>
            <option value="AU">Australia</option>
            <option value="OT">Another country</option>
          </select>
          {form.country !== "US" ? <span className="mt-1 block text-xs font-normal text-amber-800">Payouts are only available to partners in the United States right now.</span> : null}
        </label>
        <fieldset>
          <legend className="text-sm font-medium">How will you share Selestial?</legend>
          <div className="mt-2 flex flex-wrap gap-2">
            {CHANNELS.map((c) => {
              const on = form.channels.includes(c.key);
              return (
                <label key={c.key} className={`cursor-pointer rounded-full border px-3 py-1 text-sm ${on ? "border-[#6838ef] bg-[#eee8ff] text-[#3f1d9e]" : "border-[#ddd6f3]"}`}>
                  <input type="checkbox" className="sr-only" checked={on} onChange={() => setForm({ ...form, channels: on ? form.channels.filter((x) => x !== c.key) : [...form.channels, c.key] })} />
                  {c.label}
                </label>
              );
            })}
          </div>
        </fieldset>
        <label className="text-sm font-medium">
          Who is your audience? (optional)
          <textarea className={field} rows={3} maxLength={600} value={form.audience} onChange={(e) => setForm({ ...form, audience: e.target.value })} placeholder="For example: residential cleaning owners in Texas, about 2,000 newsletter readers." />
        </label>
        {!existing ? (
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" required checked={form.agree} onChange={(e) => setForm({ ...form, agree: e.target.checked })} className="mt-1 accent-[#6838ef]" />
            <span>
              I agree to the{" "}
              <a className="font-medium text-[#5126c7] underline" href={href("/terms")} target="_blank" rel="noreferrer">
                Selestial Partners program terms
              </a>{" "}
              and will disclose that I may earn a commission when I share my link.
            </span>
          </label>
        ) : null}
        {error ? <Banner tone="warning">{error}</Banner> : null}
        <button type="submit" className={button} disabled={busy || form.channels.length === 0 || (!existing && !form.agree) || !me.emailVerified}>
          {busy ? "Saving…" : existing ? "Resubmit application" : me.customer ? "Join and get my link" : "Submit application"}
        </button>
      </form>
    </div>
  );
}

export function ApplicationPage() {
  const me = useQuery(api.partners.me, {});
  if (!me) return <Loading />;
  const p = me.partner;
  if (!p) return null;
  const steps = [
    { label: "Application received", done: true },
    { label: "Review by the Selestial team", done: p.status === "active", current: p.status === "applied" || p.status === "changes_requested" },
    { label: "Get your link and start sharing", done: false, current: p.status === "active" },
  ];
  return (
    <div className="mx-auto grid max-w-xl gap-5">
      <h1 className="text-2xl font-semibold">Your application</h1>
      {p.status === "applied" ? <Banner tone="info">Thanks for applying. Our team reviews every application, usually within a few business days, and we&rsquo;ll email you when there&rsquo;s a decision.</Banner> : null}
      {p.status === "changes_requested" ? (
        <Banner tone="warning">
          We need a change before we can approve your application: {p.statusNote}{" "}
          <NextLink className="font-medium underline" href={href("/onboarding")}>
            Update your application
          </NextLink>
        </Banner>
      ) : null}
      {p.status === "rejected" ? <Banner tone="warning">This application wasn&rsquo;t approved. {p.statusNote}</Banner> : null}
      {p.status === "suspended" ? <Banner tone="warning">Your partner account is paused while our team reviews it. Your earned balance is kept. Contact partners support with any questions.</Banner> : null}
      {p.status === "active" ? (
        <Banner tone="success">
          You&rsquo;re approved.{" "}
          <NextLink className="font-medium underline" href={href("/dashboard")}>
            Get your link
          </NextLink>
        </Banner>
      ) : null}
      <Panel title="What happens next">
        <ol className="grid gap-3">
          {steps.map((s) => (
            <li key={s.label} className="flex items-center gap-3 text-sm">
              {s.done ? <CheckCircle size={20} weight="fill" className="text-[#6838ef]" /> : <Clock size={20} className={s.current ? "text-[#6838ef]" : "text-[#b7afcf]"} />}
              <span className={s.current ? "font-medium" : s.done ? "" : "text-[#8a83a3]"}>{s.label}</span>
            </li>
          ))}
        </ol>
      </Panel>
    </div>
  );
}

// ── Overview ─────────────────────────────────────────────────────────────────────────────────────

const noSubscribe = () => () => {};
function useOrigin(): string {
  return useSyncExternalStore(noSubscribe, () => window.location.origin, () => "");
}

function linkUrl(origin: string, code: string, link?: { id: string; destination: string }) {
  const params = new URLSearchParams();
  if (link) {
    params.set("to", link.destination);
    params.set("l", link.id);
  }
  const q = params.toString();
  return `${origin}/r/${code}${q ? `?${q}` : ""}`;
}

function CopyButton({ value, label = "Copy" }: { value: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className={quiet}
      onClick={() => {
        void navigator.clipboard?.writeText(value).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1800);
        });
      }}
    >
      <Copy size={16} /> {copied ? "Copied" : label}
    </button>
  );
}

function Figures({ totals }: { totals: { pendingCents: number; availableCents: number; processingCents: number; paidCents: number; reversedCents: number } }) {
  const items = [
    { label: "Pending", value: totals.pendingCents, hint: "Earned, still in the holding period." },
    { label: "Available", value: totals.availableCents, hint: totals.availableCents < 0 ? "Negative after a refund of paid commission. Future earnings cover it." : "Ready for the next monthly payout." },
    { label: "Processing", value: totals.processingCents, hint: "In a payout being sent." },
    { label: "Paid", value: totals.paidCents, hint: "Sent to your Stripe account." },
  ];
  return (
    <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
      {items.map((i) => (
        <div key={i.label} className="rounded-2xl border border-[#ece8f7] bg-white p-4">
          <dt className="text-xs font-medium uppercase tracking-wide text-[#8a83a3]">{i.label}</dt>
          <dd className={`mt-1 text-2xl font-semibold tabular-nums ${i.value < 0 ? "text-amber-700" : ""}`}>{money(i.value)}</dd>
          <p className="mt-1 text-xs text-[#5b5472]">{i.hint}</p>
        </div>
      ))}
    </dl>
  );
}

export function DashboardPage() {
  const me = useQuery(api.partners.me, {});
  const data = useQuery(api.partners.overview, {});
  const links = useQuery(api.partners.links, {});
  const origin = useOrigin();
  if (!me || data === undefined || links === undefined) return <Loading />;
  if (!data || !me.partner) return null;
  const main = links ? linkUrl(origin, links.code) : "";
  const isNew = data.referrals.length === 0 && data.commissions.length === 0;
  const canBePaid = RULES_V1.countries.includes(me.partner.country);
  const next = canBePaid && (!me.partner.hasPayoutAccount || !me.partner.payoutsEnabled) ? { text: "Set up payouts with Stripe so we can pay you when commissions become available.", cta: "Set up payouts", to: href("/payouts") } : isNew ? { text: "Share your link with a cleaning-business owner who could use Selestial.", cta: "Get sharing ideas", to: href("/resources") } : null;
  return (
    <div className="grid gap-6">
      <div>
        <h1 className="text-2xl font-semibold">{isNew ? `Welcome, ${me.partner.name.split(" ")[0]}` : "Overview"}</h1>
        {data.rules.published ? <p className="mt-1 text-sm text-[#5b5472]">Payouts are prepared once a month; the next is around {payoutDay(data.nextPayoutAt)}.{data.payoutBlocked ? ` ${data.payoutBlocked}` : ""}</p> : null}
      </div>
      {!data.rules.published ? <Banner tone="info">The program terms are being finalized. Referrals and commissions are tracked now; payouts start once the terms are published.</Banner> : null}
      <Panel title="Your referral link" action={<NextLink className="text-sm font-medium text-[#5126c7]" href={href("/resources")}>More links</NextLink>}>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <code className="flex-1 truncate rounded-lg bg-[#f8f9fc] px-3 py-2 text-sm">{main}</code>
          <CopyButton value={main} label="Copy link" />
        </div>
        <p className="mt-2 text-xs text-[#5b5472]">
          Partner code: <strong>{links?.code}</strong> &middot; {links?.clicks30d ?? 0} link visits in the last 30 days. A visit isn&rsquo;t a referral: a referral starts when a business creates its account.
        </p>
      </Panel>
      {next ? (
        <div className="flex flex-col gap-3 rounded-2xl border border-[#e4ddfb] bg-[#eee8ff] p-5 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-[#3f1d9e]">
            <strong>Next step:</strong> {next.text}
          </p>
          <NextLink className={button} href={next.to}>
            {next.cta}
          </NextLink>
        </div>
      ) : null}
      {isNew ? null : <Figures totals={data.totals} />}
      {isNew ? (
        <Panel title="How it works">
          <ol className="grid gap-2 text-sm text-[#4b4463] md:grid-cols-4">
            <li>1. Share your link.</li>
            <li>2. A business creates its Selestial account through it.</li>
            <li>3. It pays for a plan: you earn a commission, held for {data.rules.holdDays} days.</li>
            <li>4. Available balances of {money(data.rules.minimumPayoutCents)} or more are paid monthly.</li>
          </ol>
        </Panel>
      ) : (
        <Panel title="Recent referrals" action={<NextLink className="text-sm font-medium text-[#5126c7]" href={href("/referrals")}>All referrals</NextLink>}>
          <ReferralList rows={data.referrals.slice(0, 5)} paidInvoices={data.rules.paidInvoices} />
        </Panel>
      )}
    </div>
  );
}

// ── Referrals ────────────────────────────────────────────────────────────────────────────────────

const REFERRAL_WORDS: Record<string, { label: string; detail: string }> = {
  registered: { label: "Registered", detail: "Created a Selestial account. No commission until they pay for a plan." },
  subscribed: { label: "Subscribed", detail: "Paying for a plan. Commissions are recorded as payments arrive." },
  complete: { label: "Complete", detail: "All eligible payments have earned commission." },
  ineligible: { label: "Not eligible", detail: "This referral can't earn commission." },
};

function ReferralList({ rows, paidInvoices }: { rows: { id: string; label: string; status: string; ineligibleReason: string | null; lockedAt: number; commissions: number }[]; paidInvoices: number }) {
  if (rows.length === 0) return <p className="text-sm text-[#5b5472]">No referrals yet. When a business creates its account through your link, it appears here.</p>;
  return (
    <ul className="divide-y divide-[#f0ecfa]">
      {rows.map((r) => {
        const words = REFERRAL_WORDS[r.status] ?? REFERRAL_WORDS.registered;
        const stage = r.status === "registered" ? 1 : r.status === "ineligible" ? 0 : 2;
        return (
          <li key={r.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="font-medium">{r.label}</p>
              <p className="text-xs text-[#5b5472]">
                Referred {date(r.lockedAt)} &middot; {r.status === "ineligible" ? (r.ineligibleReason ?? words.detail) : words.detail}
              </p>
            </div>
            <div className="flex items-center gap-3">
              <div className="flex items-center gap-1" aria-label={`${r.commissions} of ${paidInvoices} paid invoices earned commission`}>
                {Array.from({ length: paidInvoices }, (_, i) => (
                  <span key={i} className={`h-1.5 w-6 rounded-full ${i < r.commissions ? "bg-[#6838ef]" : stage === 0 ? "bg-[#eee]" : "bg-[#e4ddfb]"}`} />
                ))}
              </div>
              <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${r.status === "ineligible" ? "bg-[#f3f2f7] text-[#5b5472]" : "bg-[#eee8ff] text-[#3f1d9e]"}`}>{words.label}</span>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

export function ReferralsPage() {
  const data = useQuery(api.partners.overview, {});
  if (data === undefined) return <Loading />;
  if (!data) return null;
  return (
    <div className="grid gap-5">
      <h1 className="text-2xl font-semibold">Referrals</h1>
      <p className="text-sm text-[#5b5472]">Businesses that created a Selestial account through your link or code. To protect their privacy you see a shortened business name and status only.</p>
      <Panel>
        <ReferralList rows={data.referrals} paidInvoices={data.rules.paidInvoices} />
      </Panel>
    </div>
  );
}

// ── Earnings & payouts ───────────────────────────────────────────────────────────────────────────

const COMMISSION_WORDS: Record<string, string> = {
  pending: "Pending: becomes available after the holding period.",
  available: "Available for the next payout.",
  reserved: "In a payout being prepared.",
  processing: "Being sent.",
  transferred: "Paid to your Stripe account.",
  paid: "Paid.",
  reversed: "Reversed after a refund.",
};

const PAYOUT_WORDS: Record<string, string> = { reserved: "Preparing", processing: "Sending", transferred: "Sent to Stripe", paid: "Paid", failed: "Not completed", returned: "Returned" };

export function EarningsPage() {
  const data = useQuery(api.partners.overview, {});
  const me = useQuery(api.partners.me, {});
  if (data === undefined || me === undefined) return <Loading />;
  if (!data || !me?.partner) return null;
  return (
    <div className="grid gap-6">
      <h1 className="text-2xl font-semibold">Earnings &amp; payouts</h1>
      <Figures totals={data.totals} />
      {data.totals.reversedCents > 0 ? <p className="text-sm text-[#5b5472]">{money(data.totals.reversedCents)} has been reversed because of refunds; it&rsquo;s already taken out of the figures above.</p> : null}
      <PayoutSetup partner={me.partner} blocked={data.payoutBlocked} nextPayoutAt={data.nextPayoutAt} />
      <Panel title="Commissions">
        {data.commissions.length === 0 ? (
          <p className="text-sm text-[#5b5472]">No commissions yet. You earn when a business you referred pays for a plan.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">Commissions</caption>
              <thead className="text-xs uppercase tracking-wide text-[#8a83a3]">
                <tr>
                  <th scope="col" className="py-2 pr-3 font-medium">Business</th>
                  <th scope="col" className="py-2 pr-3 font-medium">Earned</th>
                  <th scope="col" className="py-2 pr-3 text-right font-medium">Payment</th>
                  <th scope="col" className="py-2 pr-3 text-right font-medium">Commission</th>
                  <th scope="col" className="py-2 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#f0ecfa]">
                {data.commissions.map((c) => (
                  <tr key={c.id}>
                    <td className="py-2.5 pr-3">
                      {c.label} <span className="text-xs text-[#8a83a3]">payment {c.ordinal}</span>
                    </td>
                    <td className="py-2.5 pr-3">{date(c.earnedAt)}</td>
                    <td className="py-2.5 pr-3 text-right tabular-nums">{money(c.eligibleCents)}</td>
                    <td className="py-2.5 pr-3 text-right tabular-nums">
                      {money(c.cents)}
                      {c.reversedCents > 0 ? <span className="block text-xs text-amber-700">−{money(c.reversedCents)} reversed</span> : null}
                    </td>
                    <td className="py-2.5 text-xs text-[#5b5472]">{c.state === "pending" ? `Available ${date(c.availableAt)}` : (COMMISSION_WORDS[c.state] ?? c.state)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      {data.adjustments.length > 0 ? (
        <Panel title="Adjustments">
          <ul className="divide-y divide-[#f0ecfa] text-sm">
            {data.adjustments.map((a) => (
              <li key={a.id} className="flex justify-between gap-3 py-2">
                <span>
                  {a.reason} <span className="text-xs text-[#8a83a3]">{date(a.at)}</span>
                </span>
                <span className={`tabular-nums ${a.cents < 0 ? "text-amber-700" : ""}`}>{money(a.cents)}</span>
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}
      <Panel title="Payout history">
        {data.payouts.length === 0 ? (
          <p className="text-sm text-[#5b5472]">No payouts yet.</p>
        ) : (
          <ul className="divide-y divide-[#f0ecfa] text-sm">
            {data.payouts.map((p) => (
              <li key={p.id} className="flex flex-col gap-1 py-2.5 sm:flex-row sm:items-center sm:justify-between">
                <span>
                  {date(p.createdAt)} &middot; <strong className="tabular-nums">{money(p.cents)}</strong>
                </span>
                <span className={`text-xs ${p.status === "failed" || p.status === "returned" ? "text-amber-700" : "text-[#5b5472]"}`}>
                  {PAYOUT_WORDS[p.status] ?? p.status}
                  {p.problem ? ` · ${p.problem}` : ""}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}

function PayoutSetup({ partner, blocked, nextPayoutAt }: { partner: { country: string; hasPayoutAccount: boolean; payoutsEnabled: boolean; payoutDetailsSubmitted: boolean; payoutProblem: string | null; approvedForPayout: boolean; held: boolean }; blocked: string | null; nextPayoutAt: number }) {
  const start = useAction(api.partners.startPayoutSetup);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const steps = [
    { label: "Set up a Stripe payout account", done: partner.payoutDetailsSubmitted },
    { label: "Stripe verifies your details", done: partner.payoutsEnabled },
    { label: "Selestial reviews your first payout", done: partner.approvedForPayout },
  ];
  const open = async () => {
    setBusy(true);
    setError(null);
    try {
      window.location.assign(await start({}));
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  };
  return (
    <Panel title="Payout setup">
      {partner.country !== "US" ? (
        <Banner tone="info">Payouts are only available to partners in the United States right now. Your commissions are still tracked.</Banner>
      ) : (
        <>
          <ol className="grid gap-2 sm:grid-cols-3">
            {steps.map((s, i) => (
              <li key={s.label} className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-sm ${s.done ? "border-[#e4ddfb] bg-[#eee8ff]" : "border-[#ece8f7]"}`}>
                {s.done ? <CheckCircle size={18} weight="fill" className="text-[#6838ef]" /> : <span className="flex size-[18px] items-center justify-center rounded-full border border-[#b7afcf] text-[10px]">{i + 1}</span>}
                {s.label}
              </li>
            ))}
          </ol>
          <p className="mt-3 text-sm text-[#5b5472]">
            Stripe collects and verifies your identity, bank account and tax details (Form W-9). Selestial never sees your bank details. You can share your link and earn commissions before this is done; payouts need it.
          </p>
          {partner.payoutProblem ? <div className="mt-3"><Banner tone="warning">{partner.payoutProblem}</Banner></div> : null}
          {blocked ? <p className="mt-3 text-sm"><strong>Why there&rsquo;s no payout yet:</strong> {blocked}</p> : <p className="mt-3 text-sm">Your available balance goes into the next monthly payout, prepared around {payoutDay(nextPayoutAt)}.</p>}
          {error ? <div className="mt-3"><Banner tone="warning">{error}</Banner></div> : null}
          <button type="button" className={`${button} mt-4`} onClick={() => void open()} disabled={busy}>
            <ArrowSquareOut size={16} /> {busy ? "Opening Stripe…" : !partner.hasPayoutAccount ? "Set up payouts with Stripe" : partner.payoutsEnabled ? "Update payout details" : "Continue Stripe setup"}
          </button>
        </>
      )}
    </Panel>
  );
}

/** Stripe sends the partner back here. The visit proves nothing: the status is read from Stripe. */
export function PayoutReturnPage({ refresh }: { refresh?: boolean }) {
  const check = useAction(api.partners.refreshPayoutStatus);
  const start = useAction(api.partners.startPayoutSetup);
  const [result, setResult] = useState<{ payoutsEnabled: boolean; detailsSubmitted: boolean; problem: string | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (refresh) {
      // The Stripe link expired or was reused: open a fresh one.
      start({}).then((url) => window.location.assign(url), (e) => setError(errorText(e)));
      return;
    }
    check({}).then(setResult, (e) => setError(errorText(e)));
  }, [check, start, refresh]);
  return (
    <div className="mx-auto grid max-w-lg gap-4">
      <h1 className="text-2xl font-semibold">Payout setup</h1>
      {error ? <Banner tone="warning">{error}</Banner> : null}
      {!result && !error ? <Banner tone="info">{refresh ? "Opening Stripe again…" : "Checking with Stripe…"}</Banner> : null}
      {result?.payoutsEnabled ? <Banner tone="success">Stripe has verified your payout account. Eligible earnings will be paid on the monthly schedule.</Banner> : null}
      {result && !result.payoutsEnabled && result.detailsSubmitted ? <Banner tone="info">Thanks. Stripe is verifying your details; this can take a day or two. We&rsquo;ll email you if anything else is needed.</Banner> : null}
      {result && !result.detailsSubmitted ? <Banner tone="warning">{result.problem ?? "Your Stripe setup isn't finished yet."} You can continue it any time from Earnings &amp; payouts.</Banner> : null}
      <NextLink className={quiet} href={href("/earnings")}>
        Back to earnings &amp; payouts
      </NextLink>
    </div>
  );
}

// ── Resources ────────────────────────────────────────────────────────────────────────────────────

const DISCLOSURE = "I'm a Selestial Partner and may earn a commission if you sign up through my link.";

function drafts(link: string) {
  return [
    { channel: "Email", subject: "A tool I think you'd like for your cleaning business", body: `Hi {name},\n\nI wanted to share Selestial, an AI operating platform built for cleaning companies. Its AI team helps with sales follow-up, booking, dispatch, client care and hiring, and you stay in control of what it does.\n\nYou can take a look here: ${link}\n\n${DISCLOSURE}\n\n{your name}` },
    { channel: "Text message", subject: "", body: `Hi {name}, thought of you: Selestial helps cleaning companies with booking, follow-up and hiring using AI. ${link} (I'm a Selestial Partner and may earn a commission.)` },
    { channel: "Social post", subject: "", body: `Running a cleaning business means juggling leads, schedules, clients and hiring. Selestial is an AI operating platform built for exactly that. ${link}\n\n#ad: I'm a Selestial Partner and may earn a commission.` },
  ];
}

export function ResourcesPage() {
  const links = useQuery(api.partners.links, {});
  const create = useMutation(api.partners.createLink);
  const origin = useOrigin();
  const [destination, setDestination] = useState<(typeof DESTINATION_OPTIONS)[number]["key"]>("home");
  const [campaign, setCampaign] = useState("");
  const [error, setError] = useState<string | null>(null);
  const main = useMemo(() => (links ? linkUrl(origin, links.code) : ""), [links, origin]);
  const [edited, setEdited] = useState<Record<number, string>>({});
  if (links === undefined) return <Loading />;
  if (!links) return null;
  const list = drafts(main);
  return (
    <div className="grid gap-6">
      <h1 className="text-2xl font-semibold">Links &amp; resources</h1>
      <Panel title="Your links">
        <ul className="grid gap-2">
          <li className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <span className="w-40 shrink-0 text-sm font-medium">Selestial home</span>
            <code className="flex-1 truncate rounded-lg bg-[#f8f9fc] px-3 py-2 text-xs">{main}</code>
            <CopyButton value={main} />
          </li>
          {links.links.map((l) => {
            const url = linkUrl(origin, links.code, l);
            return (
              <li key={l.id} className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <span className="w-40 shrink-0 text-sm font-medium">
                  {DESTINATION_OPTIONS.find((d) => d.key === l.destination)?.label}
                  {l.campaign ? <span className="block text-xs font-normal text-[#8a83a3]">{l.campaign}</span> : null}
                </span>
                <code className="flex-1 truncate rounded-lg bg-[#f8f9fc] px-3 py-2 text-xs">{url}</code>
                <span className="text-xs text-[#8a83a3]">{l.clicks30d} visits (30d)</span>
                <CopyButton value={url} />
              </li>
            );
          })}
        </ul>
        <form
          className="mt-4 flex flex-col gap-2 border-t border-[#f0ecfa] pt-4 sm:flex-row sm:items-end"
          onSubmit={(e) => {
            e.preventDefault();
            setError(null);
            create({ destination, campaign: campaign || undefined }).then(() => setCampaign(""), (err) => setError(errorText(err)));
          }}
        >
          <label className="text-sm font-medium">
            Page
            <select className={field} value={destination} onChange={(e) => setDestination(e.target.value as typeof destination)}>
              {DESTINATION_OPTIONS.map((d) => (
                <option key={d.key} value={d.key}>
                  {d.label}
                </option>
              ))}
            </select>
          </label>
          <label className="flex-1 text-sm font-medium">
            Campaign label (optional)
            <input className={field} value={campaign} onChange={(e) => setCampaign(e.target.value)} maxLength={40} placeholder="newsletter-june" />
          </label>
          <button type="submit" className={button}>
            <LinkIcon size={16} /> Create link
          </button>
        </form>
        {error ? <div className="mt-2"><Banner tone="warning">{error}</Banner></div> : null}
      </Panel>

      <Panel title="Message drafts">
        <p className="mb-4 text-sm text-[#5b5472]">Edit these before you send them. They use approved facts about Selestial only. Selestial never sends, posts or messages anyone for you.</p>
        <div className="grid gap-4 md:grid-cols-3">
          {list.map((d, i) => {
            const text = edited[i] ?? (d.subject ? `Subject: ${d.subject}\n\n${d.body}` : d.body);
            return (
              <div key={d.channel} className="flex flex-col gap-2">
                <label className="text-sm font-medium" htmlFor={`draft-${i}`}>
                  {d.channel}
                </label>
                <textarea id={`draft-${i}`} className={`${field} min-h-48 font-mono text-xs`} value={text} onChange={(e) => setEdited({ ...edited, [i]: e.target.value })} />
                <CopyButton value={text} label="Copy draft" />
              </div>
            );
          })}
        </div>
      </Panel>

      <Panel title="Disclosing that you're a partner">
        <p className="text-sm text-[#4b4463]">The US Federal Trade Commission expects you to tell people, clearly and close to your link, that you may earn a commission. For example:</p>
        <ul className="mt-2 grid gap-1 text-sm">
          <li>&ldquo;{DISCLOSURE}&rdquo;</li>
          <li>&ldquo;#ad: Selestial affiliate link.&rdquo;</li>
        </ul>
        <p className="mt-2 text-xs text-[#8a83a3]">This is guidance, not legal advice. Texting people you don&rsquo;t know, or who haven&rsquo;t agreed to hear from you, may break the law: only message people who expect it.</p>
      </Panel>

      <Panel title="Brand assets and product facts">
        <ul className="grid gap-2 text-sm text-[#4b4463]">
          <li>Selestial is an AI operating platform built for cleaning companies.</li>
          <li>Plans: Operate and Recruiter. Pricing is on selestial.io; please don&rsquo;t quote prices or discounts that aren&rsquo;t published there.</li>
          <li>Logos, product images and videos: your partner manager shares the approved kit once you&rsquo;re active. Please don&rsquo;t edit the logo or imply you&rsquo;re Selestial.</li>
        </ul>
      </Panel>
    </div>
  );
}

// ── Settings ─────────────────────────────────────────────────────────────────────────────────────

export function SettingsPage() {
  const me = useQuery(api.partners.me, {});
  const clerk = useClerk();
  const update = useMutation(api.partners.updateProfile);
  const [saved, setSaved] = useState<string | null>(null);
  if (!me) return <Loading />;
  const p = me.partner;
  if (!p) return null;
  const toggle = async (emailOptOut: boolean) => {
    try {
      await update({ name: p.name, kind: p.kind, publicName: p.publicName ?? undefined, website: p.website ?? undefined, audience: p.audience ?? undefined, country: p.country, channels: p.channels, emailOptOut });
      setSaved("Saved.");
    } catch (e) {
      setSaved(errorText(e));
    }
  };
  return (
    <div className="mx-auto grid max-w-xl gap-5">
      <h1 className="text-2xl font-semibold">Settings</h1>
      <Panel title="Profile">
        <dl className="grid gap-2 text-sm">
          <div className="flex justify-between gap-3"><dt className="text-[#5b5472]">Name</dt><dd>{p.name}</dd></div>
          <div className="flex justify-between gap-3"><dt className="text-[#5b5472]">Sign-in email</dt><dd>{me.email}</dd></div>
          <div className="flex justify-between gap-3"><dt className="text-[#5b5472]">Partner code</dt><dd>{p.code}</dd></div>
          <div className="flex justify-between gap-3"><dt className="text-[#5b5472]">Country</dt><dd>{p.country}</dd></div>
        </dl>
        <NextLink className={`${quiet} mt-4`} href={href("/onboarding")}>
          Edit profile
        </NextLink>
      </Panel>
      <Panel title="Email">
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1 accent-[#6838ef]" checked={!p.emailOptOut} onChange={(e) => void toggle(!e.target.checked)} />
          <span>Email me about new commissions and program updates (at most one commission email a day). Account and payout emails are always sent.</span>
        </label>
        {saved ? <p className="mt-2 text-xs text-[#5b5472]" role="status">{saved}</p> : null}
      </Panel>
      <Panel title="Security">
        <p className="text-sm text-[#4b4463]">You sign in with your Selestial account. Change your password and two-step verification in your account settings.</p>
        <button type="button" className={`${quiet} mt-3`} onClick={() => clerk.openUserProfile()}>
          Account security
        </button>
      </Panel>
      <Panel title="Payouts">
        <NextLink className={quiet} href={href("/earnings")}>
          <CurrencyDollar size={16} /> Manage payout setup
        </NextLink>
      </Panel>
    </div>
  );
}

export type PartnerId = Id<"partners">;
