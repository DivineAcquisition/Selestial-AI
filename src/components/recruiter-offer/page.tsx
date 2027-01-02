import Link from "next/link";
import type { ReactNode } from "react";

import { ConsentControls, CookiePreferencesLink } from "@/components/consent/banner";
import type { TrackingTool } from "@/lib/consent/tools";
import { Logo } from "@/components/brand/logo";
import { AgentMark } from "@/components/marketing/agent-mark";
import { hostMap, hrefFor } from "@/lib/hosts";
import { MetaDisclaimer } from "@/components/campaign/meta-disclaimer";
import {
  CONTROL,
  CTA_LABELS,
  FAQ,
  FINAL,
  FOOTER,
  GETTING_STARTED,
  HERO,
  INCLUDED,
  PRICING,
  PROBLEM,
  RECRUITER_CTA,
  faqItems,
  RECRUITER_FREE_CTA,
  RECRUITER_FREE_BILLING,
  RECRUITER_FREE_CTA_PATH,
  RECRUITER_FREE_NOTE,
  RECRUITER_INTRO_NOTE,
  recruiterFreeShown,
  RECRUITER_PRICE,
  SUPPORT_EMAIL,
  WALKTHROUGH,
  WORKFLOW,
} from "@/lib/recruiter-offer/content";
import { FooterTown, footerSky } from "@/components/marketing/town-art";
import { cn } from "@/lib/utils";

import type { PublicFreePlaces } from "../../../convex/recruiterOffer";
import { rateCardAt } from "../../../convex/lib/messagingBilling/rates";
import { RecruiterCta } from "./cta";
import { FaqList } from "./faq";
import { FreeCounter, FreePlacesProvider } from "./free-counter";
import { HeroWorkspace } from "./hero-workspace";
import { PermissionsPanel } from "./permissions-panel";
import { RecruiterDesk } from "./recruiter-desk";
import { RecruiterNav } from "./nav";
import { RecruiterVideo, RecruiterWalkthrough } from "./video";
import { RecruiterStickyCta } from "./sticky-cta";
import { WorkflowPreview } from "./workflow";

const gutter = "px-5 sm:px-6 lg:px-8";
const shell = "mx-auto max-w-6xl";
const eyebrow = "text-xs font-semibold tracking-[0.16em] text-[#5126c7] uppercase";
const h2 = "font-heading text-[30px] leading-[1.08] tracking-[-0.02em] text-strong text-balance sm:text-[40px]";
const lead = "max-w-2xl text-[15px] leading-relaxed text-muted-foreground sm:text-[17px]";

function Section({ id, label, title, intro, children, className }: { id?: string; label?: string; title: string; intro?: string; children: ReactNode; className?: string }) {
  return (
    <section id={id} aria-labelledby={id ? `${id}-title` : undefined} className={cn(gutter, "scroll-mt-24 py-20 sm:py-28", className)}>
      <div className={shell}>
        {label ? <p className={cn(eyebrow, "mb-4")}>{label}</p> : null}
        <h2 id={id ? `${id}-title` : undefined} className={h2}>
          {title}
        </h2>
        {intro ? <p className={cn(lead, "mt-4")}>{intro}</p> : null}
        <div className="mt-10 sm:mt-12">{children}</div>
      </div>
    </section>
  );
}

function Check() {
  return (
    <svg aria-hidden viewBox="0 0 16 16" className="mt-1 size-4 shrink-0 text-[#6838ef]" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3.5 8.5l3 3 6-7" />
    </svg>
  );
}

/** "$0.0025" style from the rate card's units of $0.0001. */
const unitsToDollars = (units: number) => `$${(units / 10_000).toFixed(units % 100 === 0 ? 2 : units % 10 === 0 ? 3 : 4)}`;

/** While checkout is closed, the actions say they are a request; this line says why, near each one. */
function ModeNote({ className, inverse = false }: { className?: string; inverse?: boolean }) {
  const note = CTA_LABELS[RECRUITER_CTA.mode].note;
  if (!note) return null;
  return <p className={cn("text-sm", inverse ? "text-white/80" : "text-muted-foreground", className)}>{note}</p>;
}

/**
 * The hero: qualifier, headline, subhead, the one action, the supporting line and the capability strip, with
 * Recruiter's desk (the agentic visual) beside them from lg and below them on smaller screens. The Recruiter film
 * sits under the headline. The only path is starting online: free while a place is left, then paid. No call is offered.
 */
function Hero({ ctaHref, free }: { ctaHref: string; free: boolean }) {
  const [before] = HERO.headline.split(HERO.highlight);
  return (
    <section id="recruiter-hero" aria-labelledby="recruiter-hero-title" className={cn(gutter, "relative isolate -mt-[72px] overflow-hidden bg-gradient-to-b from-white via-white to-[#f8f9fc] pt-28 pb-20 sm:-mt-[76px] sm:pt-36 sm:pb-24")}>
      <div aria-hidden className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(55%_45%_at_50%_0%,rgba(104,56,239,0.12),transparent_70%)]" />
      <div className={cn(shell, "flex flex-col items-center text-center")}>
        <div data-hero="copy" className="flex flex-col items-center">
          <p data-hero="qualifier" className="inline-flex max-w-full items-start gap-2 text-left rounded-2xl border border-[#e2d9ff] bg-white px-3 py-1.5 text-[11px] leading-snug font-semibold tracking-[0.12em] text-[#5126c7] uppercase shadow-[0_8px_24px_-18px_rgba(81,38,199,0.6)] sm:items-center sm:rounded-full">
            <span aria-hidden className="mt-[5px] size-1.5 shrink-0 rounded-full bg-[#6838ef] sm:mt-0" />
            {HERO.qualifier}
          </p>
          <h1 id="recruiter-hero-title" className="mt-6 max-w-4xl font-heading text-[32px] leading-[1.07] font-semibold tracking-[-0.03em] text-strong text-balance sm:text-[46px] lg:text-[52px]">
            {/* A word joiner keeps the dash on the line with the word before it. */}
            {before.replace(/\s*—$/, "\u2060—")}
            <span className="text-[#6838ef]">{HERO.highlight}</span>
          </h1>
          {/* The video right below the headline, as on the Access page and as this hero had it before. */}
          <div data-hero="vsl" className="relative mt-8 w-full max-w-4xl text-left sm:mt-10">
            <div aria-hidden className="pointer-events-none absolute -inset-3 -z-10 rounded-[28px] bg-[radial-gradient(70%_70%_at_50%_40%,rgba(104,56,239,0.16),transparent_75%)] blur-xl" />
            <RecruiterVideo />
          </div>
          <p data-hero="subhead" className="mt-8 max-w-2xl sm:mt-10 text-[16.5px] leading-relaxed text-strong sm:text-[18px]">
            {free ? HERO.freeSubhead : HERO.subhead}
          </p>
          <div className="mt-7 flex w-full flex-col items-center gap-3 sm:w-auto sm:flex-row sm:gap-5">
            <RecruiterCta href={ctaHref} position="hero" className="w-full sm:w-auto" label={free ? RECRUITER_FREE_CTA : undefined} />
          </div>
          <FreeCounter className="mt-5 w-full max-w-sm" />
          <p data-hero="supporting" className="mt-4 max-w-2xl text-sm leading-relaxed text-muted-foreground">
            {HERO.supporting}
          </p>
          <div data-hero="capabilities" className="mt-7">
            <ul aria-label="What Recruiter does" className="flex flex-wrap justify-center gap-2">
              {HERO.capabilities.map((item) => (
                <li key={item} className="flex items-center gap-2 glass-card rounded-xl px-3 py-2 text-[13px] leading-tight font-medium whitespace-nowrap text-strong">
                  <span aria-hidden className="grid size-5 shrink-0 place-items-center rounded-full bg-[#eee8ff] text-[#6838ef]">
                    <svg viewBox="0 0 16 16" className="size-3" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M4 8.5l2.5 2.5L12 5.5" />
                    </svg>
                  </span>
                  {item}
                </li>
              ))}
            </ul>
            <p className="mt-2.5 text-xs text-muted-foreground">{HERO.capabilityNote}</p>
          </div>
        </div>
        <div data-hero="desk" className="relative mt-12 w-full max-w-3xl text-left sm:mt-14">
          <div aria-hidden className="pointer-events-none absolute -inset-4 -z-10 rounded-[32px] bg-[radial-gradient(65%_65%_at_50%_40%,rgba(104,56,239,0.16),transparent_75%)] blur-xl" />
          <RecruiterDesk />
        </div>
      </div>
    </section>
  );
}

function Problem() {
  return (
    <Section id="problem" title={PROBLEM.headline}>
      <div className="grid gap-4 md:grid-cols-3">
        {PROBLEM.items.map((item, i) => (
          <div key={item.title} className="glass-card rounded-2xl p-6">
            <p className="font-heading text-sm text-[#5126c7] tabular-nums">0{i + 1}</p>
            <h3 className="mt-3 font-heading text-[19px] tracking-tight text-strong">{item.title}</h3>
            <p className="mt-2 text-[15px] leading-relaxed text-muted-foreground">{item.body}</p>
          </div>
        ))}
      </div>
      <div className="mt-6 grid items-center gap-8 rounded-3xl border border-[#e2d9ff] bg-[#eee8ff]/40 p-6 sm:p-8 lg:grid-cols-[0.9fr_1.1fr] lg:gap-12">
        <div className="flex items-start gap-4">
          <AgentMark id="recruiter" size="lg" />
          <p className="text-[16px] leading-relaxed text-strong sm:text-[17px]">{PROBLEM.answer}</p>
        </div>
        <HeroWorkspace />
      </div>
    </Section>
  );
}

function Workflow() {
  return (
    <Section id="how-it-works" label="How it works" title={WORKFLOW.headline} intro={WORKFLOW.intro} className="border-t border-border bg-[#f8f9fc]">
      <ol aria-label="The path every applicant follows" className="mb-8 grid gap-2 sm:grid-cols-5">
        {WORKFLOW.journey.map((stage, i) => {
          const owner = i === WORKFLOW.journey.length - 1;
          return (
            <li key={stage} className={cn("relative flex items-center gap-2.5 rounded-xl border px-3 py-2.5 text-[13.5px] leading-snug font-medium sm:flex-col sm:items-start sm:gap-2", owner ? "border-[#6838ef]/40 bg-[#eee8ff] text-[#5126c7]" : "border-border bg-white text-strong")}>
              <span aria-hidden className={cn("grid size-6 shrink-0 place-items-center rounded-full font-heading text-[12px] tabular-nums", owner ? "bg-[#6838ef] text-white" : "bg-[#eee8ff] text-[#5126c7]")}>
                {i + 1}
              </span>
              {stage}
            </li>
          );
        })}
      </ol>
      <WorkflowPreview />
    </Section>
  );
}

/** Malik's longer video, after the steps it talks through, with the page's own action beside it. */
function Walkthrough({ ctaHref, free }: { ctaHref: string; free: boolean }) {
  return (
    <section id={WALKTHROUGH.id} aria-labelledby={`${WALKTHROUGH.id}-title`} className={cn(gutter, "scroll-mt-24 border-t border-border pt-20 sm:pt-28")}>
      <div className={cn(shell, "grid items-center gap-8 lg:grid-cols-[minmax(0,0.75fr)_minmax(0,1.25fr)] lg:gap-14")}>
        <div className="min-w-0">
          <p className={cn(eyebrow, "mb-4")}>{WALKTHROUGH.label}</p>
          <h2 id={`${WALKTHROUGH.id}-title`} className={h2}>
            {WALKTHROUGH.headline}
          </h2>
          <p className={cn(lead, "mt-4")}>{WALKTHROUGH.copy}</p>
          <p className="mt-3 text-sm leading-relaxed text-muted-foreground">{WALKTHROUGH.note}</p>
          <RecruiterCta href={ctaHref} position="walkthrough" className="mt-7 w-full sm:w-auto" label={free ? RECRUITER_FREE_CTA : undefined} />
        </div>
        <RecruiterWalkthrough />
      </div>
    </section>
  );
}

function Included() {
  return (
    <Section id="included" label="What’s included" title={INCLUDED.headline}>
      <ol className="grid gap-px overflow-hidden rounded-3xl border border-border bg-border md:grid-cols-2 lg:grid-cols-3">
        {INCLUDED.items.map((item, i) => (
          <li key={item.title} className={cn("bg-white p-6 sm:p-7", i === INCLUDED.items.length - 1 && "md:col-span-2 lg:col-span-1")}>
            <span aria-hidden className="grid size-9 place-items-center rounded-xl bg-[#eee8ff] font-heading text-sm text-[#5126c7]">
              {i + 1}
            </span>
            <h3 className="mt-4 font-heading text-[19px] tracking-tight text-strong">{item.title}</h3>
            <p className="mt-2 text-[15px] leading-relaxed text-muted-foreground">{item.body}</p>
          </li>
        ))}
        <li className="hidden bg-[#fbfaff] p-6 sm:p-7 lg:block">
          <p className="text-[15px] leading-relaxed text-muted-foreground">
            Recruiter works with the applicants who come to you. It does not post jobs or search job boards for candidates.
          </p>
        </li>
      </ol>
    </Section>
  );
}

function GettingStarted() {
  return (
    <Section id="getting-started" label="Getting started" title={GETTING_STARTED.headline} className="border-t border-border bg-[#f8f9fc]">
      <ol className="grid gap-4 md:grid-cols-3">
        {GETTING_STARTED.steps.map((step, i) => (
          <li key={step.title} className="relative glass-card rounded-2xl p-6">
            <span className="font-heading text-[13px] text-muted-foreground tabular-nums">Step {i + 1}</span>
            <h3 className="mt-2 font-heading text-[19px] tracking-tight text-strong">{step.title}</h3>
            <p className="mt-2 text-[15px] leading-relaxed text-muted-foreground">{step.body}</p>
          </li>
        ))}
      </ol>
      <p className="mt-6 max-w-2xl text-[15px] leading-relaxed text-strong">{GETTING_STARTED.note}</p>
    </Section>
  );
}

function Control({ privacyHref, securityHref }: { privacyHref: string; securityHref: string }) {
  return (
    <Section id="control" label="Control and trust" title={CONTROL.headline}>
      <div className="grid items-start gap-10 lg:grid-cols-[1fr_1fr] lg:gap-12">
      <div className="grid gap-x-8 gap-y-7 sm:grid-cols-2">
        {CONTROL.items.map((item) => (
          <div key={item.title} className="flex gap-3">
            <Check />
            <div>
              <h3 className="font-heading text-[17px] tracking-tight text-strong">{item.title}</h3>
              <p className="mt-1.5 text-[15px] leading-relaxed text-muted-foreground">{item.body}</p>
            </div>
          </div>
        ))}
      </div>
      <PermissionsPanel />
      </div>
      <div className="mt-10 rounded-2xl border border-border bg-[#f8f9fc] p-6">
        <p className="text-[15px] leading-relaxed text-strong">{CONTROL.inbox}</p>
        <p className="mt-3 text-sm">
          <Link href={privacyHref} className="font-medium text-[#5126c7] underline-offset-4 hover:underline">
            Privacy policy
          </Link>
          <span aria-hidden className="mx-2 text-muted-foreground">·</span>
          <Link href={securityHref} className="font-medium text-[#5126c7] underline-offset-4 hover:underline">
            Security
          </Link>
        </p>
      </div>
    </Section>
  );
}

/** The messaging rate card in force now (read per request; the page revalidates every few minutes). */
function currentRates() {
  return rateCardAt(Date.now());
}

function Pricing({ ctaHref, free }: { ctaHref: string; free: boolean }) {
  const card = currentRates();
  return (
    <Section id="pricing" label="Pricing" title="Simple pricing for your hiring workspace." className="border-t border-border bg-[#f8f9fc]">
      <div className="grid gap-6 lg:grid-cols-[1.15fr_0.85fr]">
        <div className="rounded-3xl border border-[#d9ccff] bg-white p-7 shadow-[0_30px_80px_-55px_rgba(81,38,199,0.7)] sm:p-9">
          <div className="flex items-center gap-3">
            <AgentMark id="recruiter" size="lg" />
            <div>
              <h3 className="font-heading text-[22px] tracking-tight text-strong">{PRICING.name}</h3>
              <p className="text-[15px] text-muted-foreground">{PRICING.description}</p>
            </div>
          </div>
          <p className="mt-7 flex items-baseline gap-1.5">
            <span className="font-heading text-[52px] leading-none tracking-[-0.03em] text-strong">{free ? "Free" : RECRUITER_PRICE}</span>
            {free ? null : <span className="text-[15px] text-muted-foreground">/month</span>}
          </p>
          <p className="mt-2 text-sm text-muted-foreground">{free ? RECRUITER_FREE_BILLING : PRICING.billing}</p>
          <p className="mt-3 inline-block rounded-lg bg-[#eee8ff]/70 px-3 py-1.5 text-[13px] text-[#5126c7]">{free ? RECRUITER_FREE_NOTE : RECRUITER_INTRO_NOTE}</p>
          <ul className="mt-7 grid gap-2.5">
            {PRICING.included.map((item) => (
              <li key={item} className="flex gap-2.5 text-[15px] text-strong">
                <Check />
                {item}
              </li>
            ))}
          </ul>
          <FreeCounter className="mt-7" />
          <div className="mt-8">
            <RecruiterCta href={ctaHref} position="pricing" className="w-full sm:w-auto" label={free ? RECRUITER_FREE_CTA : undefined} />
            <ModeNote className="mt-3" />
          </div>
        </div>

        <div className="flex flex-col gap-4">
          <div className="glass-card rounded-2xl p-6">
            <h3 className="font-heading text-[17px] tracking-tight text-strong">AI usage and messaging</h3>
            <p className="mt-2 text-[14.5px] leading-relaxed text-muted-foreground">{free ? PRICING.freeAiUsage : PRICING.aiUsage}</p>
            <dl className="mt-4 grid gap-2 text-[14px]">
              <div className="flex justify-between gap-3">
                <dt className="text-muted-foreground">Email from your connected Gmail</dt>
                <dd className="font-medium text-strong">No Selestial charge</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-muted-foreground">Email sent through Selestial</dt>
                <dd className="font-medium text-strong tabular-nums">{unitsToDollars(card.rates.email_out)} / recipient</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-muted-foreground">Text message (optional)</dt>
                <dd className="font-medium text-strong tabular-nums">{unitsToDollars(card.rates.sms_out)} / segment out</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-muted-foreground">Texting number (optional)</dt>
                <dd className="font-medium text-strong tabular-nums">{unitsToDollars(card.numberMonthly)} / month</dd>
              </div>
            </dl>
            <p className="mt-3 text-xs text-muted-foreground">Messaging is paid from a prepaid balance at the published US rates (rate card {card.version}).</p>
          </div>
          <div className="glass-card rounded-2xl p-6">
            <h3 className="font-heading text-[17px] tracking-tight text-strong">{PRICING.upsell.title}</h3>
            <p className="mt-2 text-[14.5px] leading-relaxed text-muted-foreground">{PRICING.upsell.body}</p>
          </div>
        </div>
      </div>
    </Section>
  );
}

function Faq({ free }: { free: boolean }) {
  return (
    <Section id="faq" label="FAQs" title={FAQ.headline}>
      <FaqList items={faqItems(free)} />
    </Section>
  );
}

function Footer({ ctaHref, signInHref, links, free }: { ctaHref: string; signInHref: string; links: { href: string; label: string }[]; free: boolean }) {
  return (
    <footer id="recruiter-footer" className={cn("border-t border-border", footerSky)}>
      <div className={cn(gutter, "pt-20 pb-8")}>
        <div className={cn(shell, "rounded-3xl bg-[linear-gradient(135deg,#5126c7_0%,#6838ef_60%,#7d58f5_100%)] p-8 text-white sm:p-12")}>
          <h2 className="font-heading text-[30px] leading-tight tracking-[-0.02em] text-balance sm:text-[40px]">{FINAL.headline}</h2>
          <p className="mt-3 max-w-xl text-[15px] leading-relaxed text-white/85 sm:text-[17px]">{FINAL.body}</p>
          <div className="mt-8">
            <RecruiterCta href={ctaHref} position="final" variant="inverse" label={free ? RECRUITER_FREE_CTA : undefined} />
            <ModeNote className="mt-3 max-w-xl" inverse />
          </div>
        </div>
        <div className={cn(shell, "mt-12 flex flex-col gap-6 text-sm sm:flex-row sm:items-start sm:justify-between")}>
          <div>
            <Logo />
            <p className="mt-3 text-xs text-muted-foreground">{FOOTER.note}</p>
          </div>
          <nav aria-label="Footer">
            <ul className="flex flex-wrap gap-x-5 gap-y-2 text-muted-foreground">
              {links.map((link) => (
                <li key={link.href}>
                  <Link href={link.href} className="hover:text-strong">
                    {link.label}
                  </Link>
                </li>
              ))}
              <li>
                <a href={`mailto:${SUPPORT_EMAIL}`} className="hover:text-strong">
                  Contact
                </a>
              </li>
              <li>
                <a href={signInHref} className="hover:text-strong">
                  Sign in
                </a>
              </li>
              <li>
                <CookiePreferencesLink className="hover:text-strong" />
              </li>
            </ul>
          </nav>
        </div>
        <p className={cn(shell, "mt-8 text-xs text-muted-foreground")}>© {new Date().getUTCFullYear()} Selestial</p>
        <MetaDisclaimer className={cn(shell, "mt-3")} />
      </div>
      <FooterTown />
    </footer>
  );
}

/** Selestial Recruiter, the standalone offer: one focused page, one primary action. */
export function RecruiterOfferPage({ places = null, tools = [] }: { /** The free places when the page was rendered; null when unknown, and then no count is shown. */ places?: PublicFreePlaces | null; tools?: TrackingTool[] }) {
  const hosts = hostMap(process.env);
  // Each link points at the host that serves it (sign-in and the workspace live on the app host).
  // Once the last free place is taken, the page is the paid offer.
  const free = recruiterFreeShown(process.env) && !(places && places.used >= places.places);
  // A free start is marked so the workspace knows what was promised here (lib/recruiter-offer/content.ts).
  const ctaHref = hrefFor(free ? RECRUITER_FREE_CTA_PATH : RECRUITER_CTA.path, hosts);
  // An existing account signing in from the offer lands on the offer and its checkout, not on a locked agent.
  const signInHref = hrefFor(`/login?next=${encodeURIComponent("/app/recruiter-start")}`, hosts);
  const links = FOOTER.links.map((link) => ({ ...link, href: hrefFor(link.href, hosts) }));
  return (
    <FreePlacesProvider initial={free ? places : null}>
    <div data-site-glass className="glass-canvas site-headlines min-h-dvh">
      <a href="#content" className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[60] focus:rounded-lg focus:bg-primary focus:px-3.5 focus:py-2 focus:text-sm focus:text-primary-foreground">
        Skip to content
      </a>
      <RecruiterNav ctaHref={ctaHref} signInHref={signInHref} ctaLabel={free ? RECRUITER_FREE_CTA : undefined} />
      <ConsentControls tools={tools} />
      <main id="content">
        <Hero ctaHref={ctaHref} free={free} />
        <Problem />
        <Workflow />
        <Walkthrough ctaHref={ctaHref} free={free} />
        <Included />
        <GettingStarted />
        <Control privacyHref={hrefFor("/privacy", hosts)} securityHref={hrefFor("/security", hosts)} />
        <Pricing ctaHref={ctaHref} free={free} />
        <Faq free={free} />
      </main>
      <Footer ctaHref={ctaHref} signInHref={signInHref} links={links} free={free} />
      <RecruiterStickyCta ctaHref={ctaHref} free={free} />
    </div>
    </FreePlacesProvider>
  );
}
