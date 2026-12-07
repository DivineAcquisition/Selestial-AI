/**
 * The Selestial Partners program page (partners.selestial.io, or /partners). Server-rendered, with the public
 * site's brand pieces: the Selestial logo, its agent faces, its type scale and its motion components.
 *
 * It states only what the program rules say: no testimonials, partner counts or earnings claims, and nothing in a
 * product preview is a real or invented amount. Rates appear only once the terms are published
 * (src/lib/partners/content.ts).
 */
import { ArrowRight, Bank, Buildings, ChatsCircle, CheckCircle, Copy, CurrencyDollar, EnvelopeSimple, Handshake, HourglassMedium, Images, Lightning, LinkSimple, Megaphone,  Scales, ShieldCheck, Sparkle, UserCirclePlus, UsersThree, Wallet } from "@phosphor-icons/react/dist/ssr";
import Link from "next/link";

import { LogoGlyph, Logo } from "@/components/brand/logo";
import { AgentMark } from "@/components/marketing/agent-mark";
import { BorderBeam } from "@/components/ui/border-beam";
import { commissionSentence, FAQ, money, percent, PLAN_FACTS, RULES, termsPublished } from "@/lib/partners/content";
import { cn } from "@/lib/utils";

const STEPS = [
  { icon: LinkSimple, title: "Share your link", body: "Send your personal link to cleaning-business owners who could use an AI team. You choose who and where." },
  { icon: Buildings, title: "They join Selestial", body: "The business creates its Selestial account through your link. We remember the referral for you." },
  { icon: CurrencyDollar, title: "You earn on real payments", body: "Commission is recorded only from verified plan payments, then held briefly in case of a refund." },
  { icon: Wallet, title: "You get paid monthly", body: "Available earnings are paid in US dollars through Stripe, straight to your bank." },
] as const;

/** What a referred business gets: Selestial's AI team, in the product's own words (APPROVED_FACTS). */
const TEAM = [
  { id: "sales", role: "Sales", does: "Follows up on every quote and lead" },
  { id: "dispatch", role: "Dispatch", does: "Books and schedules the visits" },
  { id: "customer-care", role: "Care", does: "Answers clients, day and night" },
  { id: "quality", role: "Quality", does: "Checks the work and the feedback" },
  { id: "recruiter", role: "Recruiter", does: "Finds, screens and onboards cleaners" },
  { id: "retention", role: "Retention", does: "Keeps clients coming back" },
] as const;

const AUDIENCE = [
  { icon: Buildings, label: "Cleaning-company owners", body: "Already on Selestial? Join with the account you have." },
  { icon: Megaphone, label: "Creators", body: "You publish for cleaning-business owners." },
  { icon: Handshake, label: "Consultants and coaches", body: "You advise owners on growth and operations." },
  { icon: Lightning, label: "Agencies", body: "You run marketing for cleaning companies." },
  { icon: UsersThree, label: "Communities", body: "You host groups, events or forums for owners." },
] as const;

const RESOURCES = [
  { icon: Images, title: "Approved brand kit", body: "Product descriptions you can use, with logos and visuals shared once you're active." },
  { icon: EnvelopeSimple, title: "Email and text drafts", body: "Ready to edit. You choose what to send, and you send it." },
  { icon: LinkSimple, title: "Your own dashboard", body: "Your link, referrals, earnings and payouts, all in one place." },
  { icon: Scales, title: "Disclosure examples", body: "Clear wording so every recommendation stays honest." },
] as const;

const STAGES = ["Joined", "Subscribed", "Holding period", "Available", "Paid"] as const;

const display = "font-heading tracking-tight text-[#211a35]";
const eyebrow = "text-[11px] font-semibold tracking-[0.16em] text-[#5126c7] uppercase";
const lead = "text-[15px] leading-relaxed text-[#4b4463] sm:text-base";

export function PartnersLanding({ joinHref, signInHref, termsHref, privacyHref, helpHref }: { joinHref: string; signInHref: string; termsHref: string; privacyHref: string; helpHref: string }) {
  const published = termsPublished();
  const homeHref = joinHref.replace(/join$/, "");
  return (
    <div className="min-h-screen bg-[#f8f9fc] text-[#211a35]">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-lg focus:bg-white focus:px-3 focus:py-2 focus:text-sm focus:shadow">
        Skip to content
      </a>
      <header className="sticky top-0 z-40 border-b border-transparent bg-[#f8f9fc]/80 backdrop-blur-md supports-[backdrop-filter]:bg-[#f8f9fc]/70">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-5 py-3.5">
          <Link href={homeHref} className="flex items-center gap-2.5" aria-label="Selestial Partners home">
            <Logo />
            <span className="hidden rounded-full border border-[#d9cffd] bg-white px-2 py-0.5 text-xs font-semibold text-[#5126c7] min-[400px]:inline">Partners</span>
          </Link>
          <nav aria-label="Partner program" className="hidden items-center gap-1 text-sm md:flex">
            <a href="#how" className="rounded-lg px-3 py-2 text-[#4b4463] hover:bg-white hover:text-[#211a35]">
              How it works
            </a>
            <a href="#earnings" className="rounded-lg px-3 py-2 text-[#4b4463] hover:bg-white hover:text-[#211a35]">
              Earnings
            </a>
            <a href="#faq" className="rounded-lg px-3 py-2 text-[#4b4463] hover:bg-white hover:text-[#211a35]">
              Questions
            </a>
          </nav>
          <div className="flex items-center gap-2 text-sm">
            <a href={signInHref} className="rounded-lg px-3 py-2 font-medium whitespace-nowrap text-[#3d3654] hover:bg-white">
              Sign in
            </a>
            <a href={joinHref} className="inline-flex items-center gap-1.5 rounded-lg bg-[#6838ef] px-3.5 py-2 font-medium whitespace-nowrap text-white shadow-[0_8px_20px_-10px_rgba(104,56,239,0.8)] hover:bg-[#5126c7]">
              Join free
            </a>
          </div>
        </div>
      </header>

      <main id="main">
        {/* Hero */}
        <section className="relative overflow-hidden">
          <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle,rgba(33,26,53,0.08)_1px,transparent_1.2px)] bg-[length:22px_22px] [mask-image:radial-gradient(ellipse_75%_65%_at_50%_0%,black_30%,transparent_78%)]" />
          <div aria-hidden className="pointer-events-none absolute -top-40 left-1/2 h-[34rem] w-[60rem] -translate-x-1/2 rounded-full bg-[radial-gradient(closest-side,rgba(104,56,239,0.20),transparent)]" />
          <div className="relative mx-auto grid max-w-6xl gap-12 px-5 pt-14 pb-20 md:pt-20 lg:grid-cols-[1.05fr_1fr] lg:items-center">
            <div className="motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-3 motion-safe:duration-700 motion-safe:fill-mode-both">
              <p className="mb-5 inline-flex items-center gap-2 rounded-full border border-[#d9cffd] bg-white/80 px-3 py-1 text-xs font-semibold text-[#5126c7] shadow-sm">
                <Sparkle size={14} weight="fill" aria-hidden /> The Selestial cash referral program
              </p>
              <h1 className={cn(display, "text-balance text-[2.5rem] leading-[1.05] sm:text-5xl md:text-[3.5rem] md:leading-[1.03]")}>
                Introduce owners to their <span className="bg-gradient-to-r from-[#8e6df6] via-[#6838ef] to-[#5126c7] bg-clip-text text-transparent">AI team</span>. Earn cash when they become paying customers.
              </h1>
              <p className={cn(lead, "mt-5 max-w-xl text-lg")}>
                {commissionSentence(published)} Free to join, and you don&rsquo;t need a Selestial subscription.
              </p>
              <div className="mt-8 flex flex-wrap items-center gap-3">
                <a href={joinHref} className="group inline-flex items-center gap-2 rounded-xl bg-[#6838ef] px-5 py-3 font-medium text-white shadow-[0_14px_34px_-14px_rgba(104,56,239,0.85)] transition hover:bg-[#5126c7]">
                  Become a partner <ArrowRight size={16} className="transition-transform group-hover:translate-x-0.5" aria-hidden />
                </a>
                <a href={termsHref} className="rounded-xl border border-[#e4ddfb] bg-white px-4 py-3 text-sm font-medium text-[#3f1d9e] hover:border-[#cfc2ff]">
                  Read the program terms
                </a>
              </div>
              <ul className="mt-7 flex flex-wrap gap-x-5 gap-y-2 text-sm text-[#4b4463]">
                {["Free to join", "Paid through Stripe", "Your own live dashboard"].map((item) => (
                  <li key={item} className="flex items-center gap-1.5">
                    <CheckCircle size={16} weight="fill" className="text-[#6838ef]" aria-hidden /> {item}
                  </li>
                ))}
              </ul>
            </div>

            <div className="[animation-delay:120ms] motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-3 motion-safe:duration-700 motion-safe:fill-mode-both">
              <PortalPreview published={published} />
            </div>
          </div>
        </section>

        {/* Terms strip */}
        <section id="earnings" aria-label="Program terms at a glance" className="scroll-mt-20 border-y border-[#ece8f7] bg-white">
          <dl className="mx-auto grid max-w-6xl grid-cols-2 divide-[#ece8f7] px-5 md:grid-cols-4 md:divide-x">
            {(published
              ? [
                  { term: "Commission", value: percent(RULES.rateBps), note: "of collected plan revenue" },
                  { term: "Paid on", value: `${RULES.paidInvoices} invoices`, note: "each referral's first paid plan invoices" },
                  { term: "Holding period", value: `${RULES.holdDays} days`, note: "in case of a refund" },
                  { term: "Payouts", value: "Monthly", note: `${money(RULES.minimumPayoutCents)} minimum, in USD` },
                ]
              : [
                  { term: "Joining", value: "Free", note: "no subscription needed" },
                  { term: "Earn on", value: "Real payments", note: "never on clicks or sign-ups" },
                  { term: "Payouts", value: "Monthly", note: "in USD, through Stripe" },
                  { term: "Rates", value: "Coming soon", note: "published with the program terms" },
                ]
            ).map((row) => (
              <div key={row.term} className="px-2 py-7 md:px-6">
                <dt className="text-xs font-medium text-[#5b5472]">{row.term}</dt>
                <dd className={cn(display, "mt-1 text-2xl sm:text-[1.7rem]")}>{row.value}</dd>
                <dd className="mt-0.5 text-xs text-[#5b5472]">{row.note}</dd>
              </div>
            ))}
          </dl>
        </section>

        {/* How it works */}
        <section id="how" className="mx-auto max-w-6xl scroll-mt-20 px-5 py-20">
          <div>
            <p className={eyebrow}>How it works</p>
            <h2 className={cn(display, "mt-3 max-w-2xl text-3xl sm:text-4xl")}>From a link you share to cash in your bank.</h2>
          </div>
          <ol className="relative mt-12 grid gap-4 md:grid-cols-4">
            <span aria-hidden className="absolute top-7 right-[12%] left-[12%] hidden h-px bg-gradient-to-r from-[#cfc2ff] via-[#6838ef]/50 to-[#cfc2ff] md:block" />
            {STEPS.map((step, i) => (
              <li key={step.title} className="relative h-full rounded-2xl border border-[#ece8f7] bg-white p-5 shadow-[0_1px_2px_rgba(33,26,53,0.04)]">
                  <span className="relative z-10 flex size-14 items-center justify-center rounded-2xl bg-gradient-to-br from-[#8e6df6] to-[#5126c7] text-white shadow-[0_12px_24px_-12px_rgba(104,56,239,0.9)]">
                    <step.icon size={24} weight="duotone" aria-hidden />
                  </span>
                  <p className="mt-4 text-xs font-semibold text-[#6838ef]">Step {i + 1}</p>
                  <h3 className="mt-1 font-semibold">{step.title}</h3>
                  <p className="mt-1.5 text-sm leading-relaxed text-[#5b5472]">{step.body}</p>
                </li>
            ))}
          </ol>
        </section>

        {/* What they get */}
        <section className="relative overflow-hidden bg-[#160f2c] text-white">
          <div aria-hidden className="pointer-events-none absolute -top-32 -right-24 size-[30rem] rounded-full bg-[#6838ef]/35 blur-[120px]" />
          <div aria-hidden className="pointer-events-none absolute -bottom-40 -left-24 size-[26rem] rounded-full bg-[#8e6df6]/20 blur-[120px]" />
          <div className="relative mx-auto grid max-w-6xl gap-12 px-5 py-20 lg:grid-cols-[1fr_1.15fr] lg:items-center">
            <div>
              <p className="text-[11px] font-semibold tracking-[0.16em] text-[#cfc2ff] uppercase">What you&rsquo;re recommending</p>
              <h2 className="mt-3 font-heading text-3xl tracking-tight sm:text-4xl">An AI team built for cleaning companies.</h2>
              <p className="mt-4 max-w-lg text-[15px] leading-relaxed text-white/75">Selestial is an AI operating platform for cleaning companies. Its agents handle sales follow-up, booking, dispatch, client care, quality checks and hiring, while the owner stays in control of every rule and approval.</p>
              <ul className="mt-6 grid gap-2.5 text-sm">
                {PLAN_FACTS.map((plan) => (
                  <li key={plan.name} className="flex items-start gap-2.5 rounded-xl border border-white/10 bg-white/[0.04] px-3.5 py-3">
                    <CheckCircle size={18} weight="fill" className="mt-0.5 shrink-0 text-[#b39eff]" aria-hidden />
                    <span className="text-white/85">
                      <strong className="text-white">{plan.name}</strong> &middot; {money(plan.monthlyCents)}/month. {plan.note}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
            <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3" aria-label="Selestial's AI agents">
              {TEAM.map((agent) => (
                <li key={agent.id} className="group relative h-full rounded-2xl border border-white/10 bg-white/[0.05] p-4 backdrop-blur-sm transition hover:border-[#b39eff]/50 hover:bg-white/[0.08]">
                    <AgentMark id={agent.id} size="lg" />
                    <p className="mt-3 font-semibold">{agent.role}</p>
                    <p className="mt-1 text-sm leading-snug text-white/70">{agent.does}</p>
                  </li>
              ))}
            </ul>
          </div>
        </section>

        {/* Who can join */}
        <section className="mx-auto max-w-6xl px-5 py-20">
          <div className="grid gap-10 lg:grid-cols-[0.9fr_1.1fr]">
            <div>
              <p className={eyebrow}>Who it&rsquo;s for</p>
              <h2 className={cn(display, "mt-3 text-3xl sm:text-4xl")}>Anyone who reaches cleaning-business owners.</h2>
              <p className={cn(lead, "mt-4 max-w-md")}>Recommend Selestial honestly to the owners you already know. Customers get their link right away; other partners are reviewed by our team first. Payouts are available to partners in the United States.</p>
            </div>
            <ul className="grid gap-3 sm:grid-cols-2">
              {AUDIENCE.map((a, i) => (
                <li key={a.label} className={cn(i === 0 && "sm:col-span-2", "flex h-full items-start gap-3 rounded-2xl border border-[#ece8f7] bg-white p-4 transition hover:border-[#cfc2ff] hover:shadow-[0_12px_30px_-20px_rgba(104,56,239,0.6)]")}>
                    <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-[#eee8ff] text-[#5126c7]">
                      <a.icon size={20} weight="duotone" aria-hidden />
                    </span>
                    <span>
                      <span className="block font-semibold">{a.label}</span>
                      <span className="block text-sm text-[#5b5472]">{a.body}</span>
                    </span>
                  </li>
              ))}
            </ul>
          </div>
        </section>

        {/* Earnings rules */}
        <section className="border-y border-[#ece8f7] bg-white">
          <div className="mx-auto max-w-6xl px-5 py-20">
            <div>
              <p className={eyebrow}>The rules, plainly</p>
              <h2 className={cn(display, "mt-3 max-w-2xl text-3xl sm:text-4xl")}>How earnings work.</h2>
            </div>
            <div className="mt-10 grid gap-4 md:grid-cols-3">
              <RuleCard icon={CurrencyDollar} title="What earns">
                {published ? `${percent(RULES.rateBps)} of what a referred business pays for its first ${RULES.paidInvoices} paid plan invoices, after discounts and before tax.` : "A share of what a referred business pays for its first plan invoices, after discounts and before tax."} Credit and messaging top-ups don&rsquo;t earn commission.
              </RuleCard>
              <RuleCard icon={HourglassMedium} title="When it’s payable">
                {published ? `Each commission is held for ${RULES.holdDays} days in case of a refund, then becomes available. We pay available balances of ${money(RULES.minimumPayoutCents)} or more each month.` : "Each commission is held for a period in case of a refund, then becomes available and is paid monthly."}
              </RuleCard>
              <RuleCard icon={ChatsCircle} title="What doesn’t count">
                Clicks and sign-ups on their own, self-referrals, existing customers, and refunded payments. Recruiting other partners doesn&rsquo;t earn anything.
              </RuleCard>
            </div>
            <p className="mt-5 flex items-center gap-2 text-sm text-[#5b5472]">
              <ShieldCheck size={16} weight="duotone" className="text-[#6838ef]" aria-hidden /> Earnings aren&rsquo;t guaranteed. They depend entirely on businesses choosing to subscribe and keep paying.
            </p>
          </div>
        </section>

        {/* Resources */}
        <section className="mx-auto max-w-6xl px-5 py-20">
          <div className="grid gap-10 lg:grid-cols-[0.85fr_1.15fr] lg:items-start">
            <div>
              <p className={eyebrow}>Support for promoting</p>
              <h2 className={cn(display, "mt-3 text-3xl sm:text-4xl")}>Everything you need to share, nothing sent for you.</h2>
              <p className={cn(lead, "mt-4 max-w-md")}>You decide what to send and where. Selestial never posts, emails or texts anyone on your behalf.</p>
            </div>
            <ul className="grid gap-3 sm:grid-cols-2">
              {RESOURCES.map((r) => (
                <li key={r.title} className="h-full rounded-2xl border border-[#ece8f7] bg-white p-5">
                    <r.icon size={26} weight="duotone" className="text-[#6838ef]" aria-hidden />
                    <h3 className="mt-3 font-semibold">{r.title}</h3>
                    <p className="mt-1 text-sm leading-relaxed text-[#5b5472]">{r.body}</p>
                  </li>
              ))}
            </ul>
          </div>
        </section>

        {/* FAQ */}
        <section id="faq" className="mx-auto max-w-3xl scroll-mt-20 px-5 pb-20">
          <h2 className={cn(display, "text-center text-3xl")}>Questions</h2>
          <div className="mt-8 divide-y divide-[#ece8f7] rounded-2xl border border-[#ece8f7] bg-white">
            {FAQ.map((item) => (
              <details key={item.q} className="group p-5">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-medium marker:hidden">
                  {item.q}
                  <span aria-hidden className="flex size-7 shrink-0 items-center justify-center rounded-full bg-[#eee8ff] text-[#5126c7] transition-transform group-open:rotate-45">
                    +
                  </span>
                </summary>
                <p className="mt-2 text-sm leading-relaxed text-[#4b4463]">{item.a}</p>
              </details>
            ))}
          </div>
        </section>

        {/* Final call */}
        <section className="mx-auto max-w-6xl px-5 pb-20">
          <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#6838ef] via-[#5b2ee0] to-[#3f1d9e] px-6 py-14 text-center text-white">
            <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle,rgba(255,255,255,0.12)_1px,transparent_1.2px)] bg-[length:22px_22px] [mask-image:radial-gradient(ellipse_70%_80%_at_50%_50%,black,transparent)]" />
            <LogoGlyph className="absolute -right-6 -bottom-10 h-56 opacity-15" />
            <div className="relative">
              <h2 className="font-heading text-3xl tracking-tight sm:text-4xl">Know cleaning businesses that could use Selestial?</h2>
              <p className="mx-auto mt-3 max-w-xl text-white/85">Joining is free and takes a couple of minutes. Already a customer? Your link is ready in the app under Refer &amp; earn.</p>
              <a href={joinHref} className="mt-7 inline-flex items-center gap-2 rounded-xl bg-white px-5 py-3 font-medium text-[#5126c7] shadow-lg hover:bg-[#eee8ff]">
                Become a partner <ArrowRight size={16} aria-hidden />
              </a>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-[#ece8f7] bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-5 py-6 text-sm text-[#5b5472]">
          <span className="flex items-center gap-2">
            <LogoGlyph className="h-6" /> Selestial Partners
          </span>
          <nav aria-label="Partner program documents" className="flex flex-wrap gap-4">
            <a href={termsHref} className="hover:text-[#211a35]">
              Program terms
            </a>
            <a href={privacyHref} className="hover:text-[#211a35]">
              Partner privacy
            </a>
            <a href={helpHref} className="hover:text-[#211a35]">
              Help
            </a>
          </nav>
        </div>
      </footer>
    </div>
  );
}

function RuleCard({ icon: Icon, title, children }: { icon: typeof CurrencyDollar; title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-2xl border border-[#ece8f7] bg-[#fbfaff] p-5">
      <span className="flex size-10 items-center justify-center rounded-xl bg-[#eee8ff] text-[#5126c7]">
        <Icon size={20} weight="duotone" aria-hidden />
      </span>
      <h3 className="mt-3 font-semibold">{title}</h3>
      <p className="mt-1 text-sm leading-relaxed text-[#4b4463]">{children}</p>
    </div>
  );
}

/**
 * A picture of the partner dashboard: the link, the four balances and a referral's stages. It is labelled as a
 * preview and shows no amounts, so nothing in it can read as a real or promised earning.
 */
function PortalPreview({ published }: { published: boolean }) {
  return (
    <figure className="relative">
      <div aria-hidden className="absolute -inset-4 rounded-[2rem] bg-gradient-to-br from-[#8e6df6]/25 via-transparent to-[#5126c7]/20 blur-2xl" />
      <div className="relative overflow-hidden rounded-2xl border border-[#e4ddfb] bg-white shadow-[0_40px_80px_-40px_rgba(33,26,53,0.45)]">
        <BorderBeam size={160} duration={9} colorFrom="#6838ef" colorTo="#b39eff" />
        <div className="flex items-center gap-1.5 border-b border-[#ece8f7] bg-[#fbfaff] px-4 py-2.5">
          <span className="size-2.5 rounded-full bg-[#e4ddfb]" />
          <span className="size-2.5 rounded-full bg-[#e4ddfb]" />
          <span className="size-2.5 rounded-full bg-[#e4ddfb]" />
          <span className="ml-3 truncate rounded-md bg-white px-2 py-0.5 text-[11px] text-[#5b5472] ring-1 ring-[#ece8f7]">partners.selestial.io/dashboard</span>
        </div>
        <div className="grid gap-4 p-5">
          <div>
            <p className="text-[11px] font-semibold tracking-[0.14em] text-[#5126c7] uppercase">Your referral link</p>
            <div className="mt-2 flex items-center gap-2">
              <span className="flex-1 truncate rounded-lg border border-[#d9cffd] bg-[#faf9ff] px-3 py-2 font-mono text-xs text-[#211a35]">partners.selestial.io/r/your-name</span>
              <span className="inline-flex items-center gap-1 rounded-lg bg-[#6838ef] px-2.5 py-2 text-xs font-medium text-white">
                <Copy size={13} aria-hidden /> Copy
              </span>
            </div>
          </div>
          <div className="grid grid-cols-4 gap-2">
            {[
              { label: "Pending", icon: HourglassMedium },
              { label: "Available", icon: CheckCircle },
              { label: "Processing", icon: Lightning },
              { label: "Paid", icon: Bank },
            ].map((b) => (
              <div key={b.label} className="rounded-xl border border-[#ece8f7] p-2.5">
                <b.icon size={14} weight="duotone" className="text-[#6838ef]" aria-hidden />
                <p className="mt-1 text-[11px] text-[#5b5472]">{b.label}</p>
                <span aria-hidden className="mt-1.5 block h-2 w-3/4 rounded-full bg-[#eee8ff]" />
              </div>
            ))}
          </div>
          <div className="rounded-xl border border-[#ece8f7] p-3.5">
            <div className="flex items-center justify-between text-xs">
              <span className="flex items-center gap-2 font-semibold text-[#211a35]">
                <UserCirclePlus size={16} weight="duotone" className="text-[#6838ef]" aria-hidden /> A referred business
              </span>
              <span className="rounded-full bg-[#eee8ff] px-2 py-0.5 font-medium text-[#3f1d9e]">Holding period</span>
            </div>
            <ol className="mt-3 grid grid-cols-5 gap-1" aria-label="Referral stages">
              {STAGES.map((s, i) => (
                <li key={s}>
                  <span className={cn("block h-1.5 rounded-full", i < 2 ? "bg-[#6838ef]" : i === 2 ? "bg-[linear-gradient(90deg,#6838ef,#b39eff)] motion-safe:animate-pulse" : "bg-[#ece8f7]")} />
                  <span className={cn("mt-1 block truncate text-[10px]", i <= 2 ? "font-medium text-[#211a35]" : "text-[#8a83a0]")}>{s}</span>
                </li>
              ))}
            </ol>
            <p className="mt-2.5 flex items-start gap-1.5 text-xs text-[#3f1d9e]">
              <Sparkle size={13} weight="fill" className="mt-0.5 shrink-0" aria-hidden /> Your referral subscribed. Their commission is completing its holding period.
            </p>
          </div>
        </div>
      </div>
      <figcaption className="mt-3 text-center text-xs text-[#5b5472]">A preview of your partner dashboard{published ? "" : ". Rates appear when the terms are published"}.</figcaption>
    </figure>
  );
}
