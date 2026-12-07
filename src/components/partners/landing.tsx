/**
 * The Selestial Partners program page (partners.selestial.io, or /partners). Server-rendered. States only what the
 * program rules say; no testimonials, partner counts or earnings claims. Rates appear only once the terms are
 * published (src/lib/partners/content.ts).
 */
import { ArrowRight, Buildings, ChatsCircle, CheckCircle, CurrencyDollar, Handshake, Megaphone, ShieldCheck, UserCirclePlus, Wallet } from "@phosphor-icons/react/dist/ssr";
import Link from "next/link";

import { commissionSentence, FAQ, money, percent, PLAN_FACTS, RULES, termsPublished } from "@/lib/partners/content";

const STEPS = [
  { icon: UserCirclePlus, title: "Share your link", body: "Send your Selestial Partners link to cleaning-business owners who could use it." },
  { icon: Buildings, title: "They subscribe", body: "The business creates its Selestial account through your link and pays for a plan." },
  { icon: CurrencyDollar, title: "You earn", body: "A commission is recorded for each eligible plan payment, then held while refunds can still happen." },
  { icon: Wallet, title: "You get paid", body: "Available earnings are paid monthly in US dollars, through Stripe, once you've set up payouts." },
] as const;

const AUDIENCE = ["Cleaning-company owners", "Cleaning-industry creators", "Consultants and coaches", "Agencies", "Industry communities"] as const;

export function PartnersLanding({ joinHref, signInHref, termsHref, privacyHref, helpHref }: { joinHref: string; signInHref: string; termsHref: string; privacyHref: string; helpHref: string }) {
  const published = termsPublished();
  return (
    <div className="min-h-screen bg-[#f8f9fc] text-[#211a35]">
      <header className="mx-auto flex max-w-6xl items-center justify-between px-5 py-5">
        <Link href={joinHref.replace(/join$/, "")} className="flex items-center gap-2 font-semibold">
          <span aria-hidden className="inline-block size-7 rounded-lg bg-gradient-to-br from-[#8e6df6] to-[#5126c7]" />
          Selestial <span className="font-normal text-[#5126c7]">Partners</span>
        </Link>
        <nav className="flex items-center gap-2 text-sm">
          <a href={signInHref} className="rounded-lg px-3 py-2 font-medium text-[#3d3654] hover:bg-white">
            Sign in
          </a>
          <a href={joinHref} className="rounded-lg bg-[#6838ef] px-3.5 py-2 font-medium text-white hover:bg-[#5126c7]">
            Join
          </a>
        </nav>
      </header>

      <main>
        <section className="mx-auto grid max-w-6xl gap-10 px-5 pb-16 pt-10 md:grid-cols-[1.1fr_1fr] md:items-center md:pt-16">
          <div>
            <p className="mb-4 inline-flex items-center gap-2 rounded-full bg-[#eee8ff] px-3 py-1 text-xs font-semibold text-[#5126c7]">
              <Handshake size={14} weight="fill" /> Selestial Partners
            </p>
            <h1 className="text-balance text-4xl font-semibold leading-tight tracking-tight md:text-5xl">Help cleaning companies discover Selestial. Earn cash when they become customers.</h1>
            <p className="mt-5 max-w-xl text-lg text-[#4b4463]">{commissionSentence(published)} Free to join, and you don&rsquo;t need a Selestial subscription.</p>
            <div className="mt-8 flex flex-wrap items-center gap-3">
              <a href={joinHref} className="inline-flex items-center gap-2 rounded-lg bg-[#6838ef] px-5 py-3 font-medium text-white shadow-[0_10px_28px_-12px_rgba(104,56,239,0.7)] hover:bg-[#5126c7]">
                Join Selestial Partners <ArrowRight size={16} />
              </a>
              <a href={termsHref} className="rounded-lg px-4 py-3 text-sm font-medium text-[#5126c7] hover:underline">
                Read the program terms
              </a>
            </div>
          </div>
          <ol aria-label="How a referral becomes a payout" className="grid gap-3 rounded-2xl border border-[#e4ddfb] bg-white p-5 shadow-[0_1px_2px_rgba(33,26,53,0.04)]">
            {STEPS.map((step, i) => (
              <li key={step.title} className="flex gap-3 rounded-xl p-3 even:bg-[#f8f9fc]">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-[#eee8ff] text-[#5126c7]">
                  <step.icon size={18} weight="duotone" />
                </span>
                <div>
                  <p className="text-sm font-semibold">
                    {i + 1}. {step.title}
                  </p>
                  <p className="text-sm text-[#5b5472]">{step.body}</p>
                </div>
              </li>
            ))}
          </ol>
        </section>

        <section className="border-y border-[#ece8f7] bg-white">
          <div className="mx-auto grid max-w-6xl gap-10 px-5 py-14 md:grid-cols-2">
            <div>
              <h2 className="text-2xl font-semibold">What Selestial does</h2>
              <p className="mt-3 text-[#4b4463]">Selestial is an AI operating platform built for cleaning companies. Its AI team helps with sales follow-up, booking, dispatch, client care, quality and hiring, while the owner stays in control.</p>
              <ul className="mt-5 grid gap-2 text-sm">
                {PLAN_FACTS.map((plan) => (
                  <li key={plan.name} className="flex items-start gap-2">
                    <CheckCircle size={18} weight="fill" className="mt-0.5 shrink-0 text-[#6838ef]" />
                    <span>
                      <strong>{plan.name}</strong> &middot; {money(plan.monthlyCents)}/month. {plan.note}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <h2 className="text-2xl font-semibold">Who can join</h2>
              <p className="mt-3 text-[#4b4463]">Anyone who reaches cleaning-business owners and wants to recommend Selestial honestly. Existing Selestial customers can join with the account they already have.</p>
              <ul className="mt-5 flex flex-wrap gap-2">
                {AUDIENCE.map((a) => (
                  <li key={a} className="rounded-full bg-[#eee8ff] px-3 py-1 text-sm text-[#3f1d9e]">
                    {a}
                  </li>
                ))}
              </ul>
              <p className="mt-4 text-sm text-[#5b5472]">Customers get their link right away. Other partners are reviewed by our team first. Payouts are available to partners in the United States.</p>
            </div>
          </div>
        </section>

        <section className="mx-auto max-w-6xl px-5 py-14">
          <h2 className="text-2xl font-semibold">How earnings work</h2>
          <div className="mt-6 grid gap-4 md:grid-cols-3">
            <Card icon={CurrencyDollar} title="What earns">
              {published ? `${percent(RULES.rateBps)} of what a referred business pays for its first ${RULES.paidInvoices} paid plan invoices, after discounts and before tax.` : "A share of what a referred business pays for its first plan invoices, after discounts and before tax."} Credit and messaging top-ups don&rsquo;t earn commission.
            </Card>
            <Card icon={ShieldCheck} title="When it's payable">
              {published ? `Each commission is held for ${RULES.holdDays} days in case of a refund, then becomes available. We pay available balances of ${money(RULES.minimumPayoutCents)} or more each month.` : "Each commission is held for a period in case of a refund, then becomes available and is paid monthly."}
            </Card>
            <Card icon={ChatsCircle} title="What doesn't count">
              Clicks and sign-ups on their own, self-referrals, existing customers, and refunded payments. Recruiting other partners doesn&rsquo;t earn anything.
            </Card>
          </div>
          <p className="mt-4 text-sm text-[#5b5472]">Earnings aren&rsquo;t guaranteed. They depend entirely on businesses choosing to subscribe and keep paying.</p>
        </section>

        <section className="border-y border-[#ece8f7] bg-white">
          <div className="mx-auto max-w-6xl px-5 py-14">
            <h2 className="flex items-center gap-2 text-2xl font-semibold">
              <Megaphone size={22} weight="duotone" className="text-[#6838ef]" /> Support for promoting Selestial
            </h2>
            <p className="mt-3 max-w-2xl text-[#4b4463]">Partners get approved product descriptions, logos and visuals, ready-to-edit email, text and social drafts, and disclosure examples. You choose what to send and where: Selestial never posts or messages anyone for you.</p>
          </div>
        </section>

        <section className="mx-auto max-w-3xl px-5 py-14">
          <h2 className="text-2xl font-semibold">Questions</h2>
          <div className="mt-6 divide-y divide-[#ece8f7] rounded-2xl border border-[#ece8f7] bg-white">
            {FAQ.map((item) => (
              <details key={item.q} className="group p-5">
                <summary className="cursor-pointer list-none font-medium marker:hidden">{item.q}</summary>
                <p className="mt-2 text-sm text-[#4b4463]">{item.a}</p>
              </details>
            ))}
          </div>
        </section>

        <section className="mx-auto max-w-6xl px-5 pb-20">
          <div className="rounded-2xl bg-gradient-to-br from-[#6838ef] to-[#5126c7] px-6 py-10 text-center text-white">
            <h2 className="text-2xl font-semibold">Know cleaning businesses that could use Selestial?</h2>
            <p className="mx-auto mt-2 max-w-xl text-white/85">Joining is free and takes a couple of minutes.</p>
            <a href={joinHref} className="mt-6 inline-flex items-center gap-2 rounded-lg bg-white px-5 py-3 font-medium text-[#5126c7] hover:bg-[#eee8ff]">
              Join Selestial Partners <ArrowRight size={16} />
            </a>
          </div>
        </section>
      </main>

      <footer className="border-t border-[#ece8f7] bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap gap-4 px-5 py-6 text-sm text-[#5b5472]">
          <a href={termsHref}>Program terms</a>
          <a href={privacyHref}>Partner privacy</a>
          <a href={helpHref}>Help</a>
        </div>
      </footer>
    </div>
  );
}

function Card({ icon: Icon, title, children }: { icon: typeof CurrencyDollar; title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-2xl border border-[#ece8f7] bg-white p-5">
      <span className="flex size-9 items-center justify-center rounded-lg bg-[#eee8ff] text-[#5126c7]">
        <Icon size={18} weight="duotone" />
      </span>
      <h3 className="mt-3 font-semibold">{title}</h3>
      <p className="mt-1 text-sm text-[#4b4463]">{children}</p>
    </div>
  );
}
