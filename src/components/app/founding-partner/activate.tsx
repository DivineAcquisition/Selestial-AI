"use client";

import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { BIG, TRACE, WHITE } from "@/components/app/glass";
import { IntentDialog } from "@/components/app/settings/billing";
import { Logo } from "@/components/brand/logo";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Activation } from "../../../../convex/foundingPartners";

/** The invitation token, kept for this tab only once it has left the address bar. */
const STORED_TOKEN = "selestial.foundingPartnerInvite";
export const FOUNDING_PARTNER_PATH = "/app/founding-partner";

const day = (at: number) => new Date(at).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });

const REFUSED: Record<Exclude<Activation["status"], "activating" | "active">, { title: string; body: string }> = {
  wrong_account: { title: "This invitation is for a different email", body: "Sign in with the address the invitation was sent to, then open the link again." },
  unverified: { title: "Confirm your email address first", body: "Your email address isn't confirmed yet. Confirm it, then come back to this page." },
  not_found: { title: "This invitation link isn't valid", body: "It may have been copied incompletely. Open the link from the email again, or reply to the invitation and we'll help." },
  revoked: { title: "This invitation was withdrawn", body: "If you think that's a mistake, reply to the invitation email and we'll sort it out." },
  used: { title: "This invitation was already activated", body: "It was activated for a different company. If that wasn't you, reply to the invitation email." },
  ended: { title: "This Founding Partner access has ended", body: "You can choose a plan in Plan & Usage at any time." },
  has_plan: { title: "This company already has a paid plan", body: "Founding Partner access can't replace a plan you're paying for. Reply to the invitation email and we'll set it up with you." },
  has_grant: { title: "This company already has Founding Partner access", body: "Each company holds one Founding Partner grant." },
  busy: { title: "A plan change is already in progress", body: "Finish or cancel it in Plan & Usage, then activate here." },
  billing_off: { title: "Activation isn't available just yet", body: "Nothing has been charged. Reply to the invitation email and we'll finish it with you." },
  limited: { title: "Too many attempts", body: "Wait a few minutes and try again." },
  support: { title: "Only the Owner can activate", body: "A support session can't activate Founding Partner access on the Owner's behalf." },
};

function Card({ tone = "plain", title, children }: { tone?: "plain" | "good" | "wait" | "warn"; title: string; children: React.ReactNode }) {
  const ring = tone === "good" ? "border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15" : tone === "wait" ? "border-[#6838ef]/30 bg-[#f3efff] dark:bg-brand-subtle" : tone === "warn" ? "border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15" : "border-border bg-card";
  return (
    <section role="status" className={`rounded-2xl border p-6 ${ring}`}>
      <h2 className="font-heading text-xl tracking-tight text-strong">{title}</h2>
      <div className="mt-2 grid gap-3 text-[15px] leading-relaxed text-muted-foreground">{children}</div>
    </section>
  );
}

function Offer({ months, credits }: { months: number; credits: number }) {
  return (
    <div className={`rounded-3xl p-5 sm:p-6 ${WHITE} ${TRACE}`}>
      <p className="text-sm font-medium text-muted-foreground">Your Founding Partner access</p>
      <p className={`mt-1 ${BIG}`}>{months} months of Selestial Operate</p>
      <p className="mt-1 text-[15px] text-muted-foreground">Complimentary · Card required to verify</p>
      <ul className="mt-5 grid gap-2 text-[15px] text-strong">
        <li>✓ The full Operate plan: every Operate agent and platform feature</li>
        <li>✓ {credits.toLocaleString("en-US")} Selestial Credits included every month</li>
        <li>✓ Your {months} months begin the day you activate</li>
        <li>✓ No automatic charges: nothing renews unless you choose a plan</li>
      </ul>
    </div>
  );
}

/**
 * Founding Partner activation, inside the workspace. The invitation link brings the person here (signed in, with their
 * company created through the usual onboarding); the token leaves the address bar at once. The Owner activates; the
 * server checks the invited address and attaches the complimentary plan. The page then follows billing until it shows
 * the plan active, and hands a new company on to setup.
 */
export function FoundingPartnerActivation() {
  const { companyId, name, role } = useCompany();
  const owner = role === "owner";
  const router = useRouter();
  const [token, setToken] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const status = useQuery(api.foundingPartners.mine, owner ? { companyId } : "skip");
  const preview = useQuery(api.foundingPartners.preview, token ? { token } : "skip");
  const setup = useQuery(api.setup.state, { companyId });
  const activate = useMutation(api.foundingPartners.activate);
  const { busy, error, run } = useRun();
  const [outcome, setOutcome] = useState<Activation | null>(null);

  useEffect(() => {
    const fromUrl = new URLSearchParams(window.location.search).get("invite");
    let found = fromUrl;
    try {
      if (fromUrl) window.sessionStorage.setItem(STORED_TOKEN, fromUrl);
      else found = window.sessionStorage.getItem(STORED_TOKEN);
    } catch {
      // Private browsing: the token stays only in memory for this page.
    }
    // eslint-disable-next-line react-hooks/set-state-in-effect -- read once from the address bar and this tab's storage
    setToken(found);
    setReady(true);
    // The link has done its job: it leaves the address bar and history.
    if (fromUrl) router.replace(FOUNDING_PARTNER_PATH);
  }, [router]);

  const setupRequired = setup?.required === true;
  const next = setupRequired ? { href: "/app/setup", label: `Set up ${name}` } : { href: "/app", label: "Open your workspace" };
  const forget = () => {
    try {
      window.sessionStorage.removeItem(STORED_TOKEN);
    } catch {
      // Nothing kept.
    }
  };

  let body: React.ReactNode;
  if (!owner) {
    body = (
      <Card title="Founding Partner access is activated by the Owner">
        <p>Ask your company&apos;s Owner to open the invitation link and activate it.</p>
      </Card>
    );
  } else if (status === undefined || !ready || (token && preview === undefined)) {
    body = <p data-loading className="text-sm text-muted-foreground">Checking your invitation…</p>;
  } else if (status?.state === "active") {
    body = (
      <>
        <Card tone="good" title="You're a Selestial Founding Partner">
          <p>
            {status.companyName === name ? name : `${name}`} has the full Operate plan, with {status.monthlyCredits.toLocaleString("en-US")} credits included every month, at no charge
            {status.activatedAt && status.endsAt ? ` from ${day(status.activatedAt)} until ${day(status.endsAt)}` : ""}.
          </p>
          <p className="text-sm">Nothing is charged to your card during your access. Before your access ends we&apos;ll remind you; nothing renews unless you choose a plan yourself.</p>
          <div className="flex flex-wrap gap-3">
            <Button variant="primary" render={<Link href={next.href} onClick={forget} />}>
              {next.label}
            </Button>
            <Button variant="outline" render={<Link href="/app/settings/billing" />}>
              Plan & Usage
            </Button>
            <Button variant="outline" render={<Link href="/app/referrals" />}>
              Your referral link (25%)
            </Button>
          </div>
        </Card>
        <p className="text-sm text-muted-foreground">Your feedback shapes what we build next. Reply to your invitation email any time: it reaches the team directly.</p>
      </>
    );
  } else if (status?.state === "activating" || outcome?.status === "activating") {
    body = (
      <>
        <Card tone="wait" title="Activating your Founding Partner access">
          <p>Billing is setting up Operate for {name}. Every plan needs a card on file: we place a $1.00 hold to check it and release it right away. Nothing is charged, and this page updates on its own.</p>
        </Card>
        {status?.intentId ? <IntentDialog intentId={status.intentId} onClose={() => undefined} /> : null}
      </>
    );
  } else if (status?.state === "ended" || status?.state === "converted") {
    body = (
      <Card title={status.state === "converted" ? "You've moved to a paid plan" : "Your Founding Partner access has ended"}>
        <p>{status.state === "converted" ? "Thank you for being a Founding Partner. Your plan is in Plan & Usage." : "Nothing was charged. You can choose a plan in Plan & Usage at any time."}</p>
        <div>
          <Button variant="outline" render={<Link href="/app/settings/billing" />}>
            Plan & Usage
          </Button>
        </div>
      </Card>
    );
  } else if (!token || !preview || preview.state === "not_found") {
    body = <Card title={REFUSED.not_found.title}><p>{REFUSED.not_found.body}</p></Card>;
  } else if (preview.state === "revoked") {
    body = <Card title={REFUSED.revoked.title}><p>{REFUSED.revoked.body}</p></Card>;
  } else if (preview.state !== "invited") {
    body = <Card title={REFUSED.used.title}><p>{REFUSED.used.body}</p></Card>;
  } else {
    const refused = outcome && outcome.status !== "active" ? REFUSED[outcome.status] : null;
    body = (
      <>
        <Offer months={preview.months} credits={preview.monthlyCredits} />
        {refused ? (
          <Card tone="warn" title={refused.title}>
            <p>{outcome?.status === "wrong_account" ? `The invitation was sent to ${outcome.emailHint}. ${refused.body}` : refused.body}</p>
          </Card>
        ) : null}
        <section className="grid gap-3 rounded-3xl white-box p-6">
          <h2 className="font-heading text-xl tracking-tight text-strong">Activate for {name}</h2>
          <p className="text-[15px] leading-relaxed text-muted-foreground">Your {preview.months} months start now, when you activate. There&apos;s nothing to pay. A card is required to verify: we place a temporary $1 hold and release it right away.</p>
          <p className="text-sm leading-relaxed text-muted-foreground">
            Activating also sets up your Selestial Partners referral account straight away: you earn 25% on the subscriptions of cleaning companies you refer. By activating you agree to the{" "}
            <a href="/partners/terms" target="_blank" rel="noreferrer" className="text-brand-300 underline">
              partner terms
            </a>
            .
          </p>
          <div>
            <Button
              variant="primary"
              loading={busy}
              onClick={() =>
                void run(async () => {
                  const result = (await activate({ companyId, token })) as Activation;
                  setOutcome(result);
                })
              }
            >
              Activate Founding Partner access
            </Button>
          </div>
          <FormError message={error} />
        </section>
      </>
    );
  }

  return (
    <div className={setupRequired ? "min-h-screen bg-[#fbfaff] dark:bg-background" : undefined}>
      {/* During setup this page is full screen, so it carries its own header; in the workspace the shell has one. */}
      {setupRequired ? (
        <header className="border-b border-border bg-background px-5 py-4 sm:px-8">
          <div className="mx-auto flex max-w-3xl items-center justify-between">
            <Logo />
            <span className="text-xs font-semibold text-brand-300">Founding Partner</span>
          </div>
        </header>
      ) : null}
      <main className="mx-auto grid max-w-3xl gap-6 px-5 py-10 sm:px-8">
        <div>
          <p className="text-sm text-muted-foreground">Selestial Founding Partner</p>
          <h1 className={cn(BIG, "sm:text-[2rem]")}>{preview && preview.state !== "not_found" && status?.state !== "active" ? `Welcome, ${preview.firstName}` : name}</h1>
        </div>
        {body}
      </main>
    </div>
  );
}
