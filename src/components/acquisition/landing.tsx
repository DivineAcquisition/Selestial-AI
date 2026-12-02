"use client";

/**
 * The acquisition landing page (/call): the sales video and the calendar together. Every booking button scrolls to
 * the calendar on this page (#book); nothing sends the visitor to a separate booking page or another site.
 */
import { AgentMark } from "@/components/marketing/agent-mark";
import { BeamFrame, ShinyLabel } from "@/components/marketing/saas-frame";
import { outlineCta } from "@/components/marketing/chrome";
import { WelcomeVideo } from "@/components/media/welcome-video";
import { BlurFade } from "@/components/ui/blur-fade";
import { Button } from "@/components/ui/button";
import { MoonIcon } from "@/components/icons";
import { BookingCalendar } from "@/components/acquisition/calendar";
import { CALL_BOOK_ID, CALL_PAGE, CALL_WATCH_ID, SALES_VSL } from "@/lib/acquisition/content";
import { trackAcquisition } from "@/lib/acquisition/analytics";
import { marketingDisplayTitle, marketingLead, marketingPageGutter, marketingSectionTitle, marketingShell, marketingSubhead } from "@/lib/marketing/ui";
import { sectionLabel } from "@/lib/ui";
import { cn } from "@/lib/utils";

const ctaShape = "h-12! rounded-[8px]! before:rounded-[7px]!";
const sectionFrame = cn(marketingPageGutter, "scroll-mt-24 border-t border-border py-16 sm:py-24");

/** Scrolls to the calendar on this page. A plain anchor, so it works before scripts load too. */
function BookButton({ position, className }: { position: string; className?: string }) {
  return (
    <Button variant="gradient" size="xl" className={cn(ctaShape, className)} render={<a href={`#${CALL_BOOK_ID}`} data-cta-position={position} onClick={() => trackAcquisition("acquisition_cta_clicked", { position }, false)} />}>
      {CALL_PAGE.primaryCta}
    </Button>
  );
}

function VideoFallback() {
  return (
    <div className="rounded-2xl border border-border bg-card p-6 sm:p-8">
      <p className="font-heading text-lg tracking-tight text-strong">{CALL_PAGE.video.fallbackTitle}</p>
      <ul className="mt-4 grid gap-3 text-[15px] leading-relaxed text-muted-foreground">
        {CALL_PAGE.video.fallback.map((line) => (
          <li key={line} className="flex gap-3">
            <span aria-hidden className="mt-2 size-1.5 shrink-0 rounded-full bg-brand-500" />
            <span>{line}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function CallLanding() {
  return (
    <>
      <section className={cn(marketingPageGutter, "relative pb-14 pt-12 sm:pb-20 sm:pt-16")}>
        <div className={cn(marketingShell, "max-w-4xl text-center")}>
          <ShinyLabel>{CALL_PAGE.eyebrow}</ShinyLabel>
          <h1 className={cn(marketingDisplayTitle, "mx-auto max-w-3xl")}>{CALL_PAGE.headline}</h1>
          <p className={cn(marketingSubhead, "mx-auto mt-6 max-w-2xl")}>{CALL_PAGE.lead}</p>
          <div className="mt-8 flex flex-col justify-center gap-3 sm:flex-row">
            <BookButton position="hero" />
            <Button variant="outline" size="xl" className={cn(ctaShape, outlineCta)} render={<a href={`#${CALL_WATCH_ID}`} data-cta-position="hero-watch" />}>
              {CALL_PAGE.secondaryCta}
            </Button>
          </div>
          <p className="mt-4 text-sm text-muted-foreground">{CALL_PAGE.ctaNote}</p>
        </div>
      </section>

      <section id={CALL_WATCH_ID} className={sectionFrame}>
        <BlurFade inView offset={12} blur="2px" duration={0.55} className={cn(marketingShell, "max-w-4xl")}>
          <p className={cn(sectionLabel, "mb-4")}>{CALL_PAGE.video.eyebrow}</p>
          <h2 className={marketingSectionTitle}>{CALL_PAGE.video.headline}</h2>
          <div className="mt-8">
            <WelcomeVideo source={SALES_VSL} fallback={<VideoFallback />} onStart={() => trackAcquisition("acquisition_vsl_started")} onComplete={() => trackAcquisition("acquisition_vsl_completed")} />
          </div>
          <div className="mt-8">
            <BookButton position="video" />
          </div>
        </BlurFade>
      </section>

      <section className={sectionFrame}>
        <BlurFade inView offset={12} blur="2px" duration={0.55} className={marketingShell}>
          <p className={cn(sectionLabel, "mb-4")}>{CALL_PAGE.constraints.eyebrow}</p>
          <h2 className={marketingSectionTitle}>{CALL_PAGE.constraints.headline}</h2>
          <ul className="mt-10 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {CALL_PAGE.constraints.items.map((item) => (
              <li key={item.title} className="flex items-start gap-3 rounded-xl border border-border bg-card p-5">
                {item.agent === "owner" ? (
                  <span aria-hidden className="flex size-9 shrink-0 items-center justify-center rounded-full bg-brand-500/10 text-brand-300 ring-1 ring-border">
                    <MoonIcon className="size-4" />
                  </span>
                ) : (
                  <AgentMark id={item.agent} size="sm" />
                )}
                <div>
                  <p className="text-[15px] font-semibold leading-snug text-strong">{item.title}</p>
                  <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{item.body}</p>
                </div>
              </li>
            ))}
          </ul>
        </BlurFade>
      </section>

      <section className={sectionFrame}>
        <BlurFade inView offset={12} blur="2px" duration={0.55} className={marketingShell}>
          <p className={cn(sectionLabel, "mb-4")}>{CALL_PAGE.call.eyebrow}</p>
          <h2 className={marketingSectionTitle}>{CALL_PAGE.call.headline}</h2>
          <ol className="mt-10 grid gap-4 lg:grid-cols-3">
            {CALL_PAGE.call.points.map((point, index) => (
              <li key={point.title} className="rounded-2xl border border-border bg-card p-6">
                <span className="font-heading text-sm text-brand-300 tabular-nums">0{index + 1}</span>
                <p className="mt-3 font-heading text-lg tracking-tight text-strong">{point.title}</p>
                <p className="mt-2 text-sm leading-relaxed text-muted-foreground sm:text-[15px]">{point.body}</p>
              </li>
            ))}
          </ol>
          <p className="mt-6 text-sm text-muted-foreground">{CALL_PAGE.call.note}</p>
          <div className="mt-8">
            <BookButton position="call" />
          </div>
        </BlurFade>
      </section>

      <section id={CALL_BOOK_ID} className={sectionFrame}>
        <div className={marketingShell}>
          <div className="mx-auto max-w-2xl text-center">
            <p className={cn(sectionLabel, "mb-4")}>{CALL_PAGE.book.eyebrow}</p>
            <h2 className={cn(marketingSectionTitle, "mx-auto")}>{CALL_PAGE.book.headline}</h2>
            <p className={cn(marketingLead, "mx-auto mt-4")}>{CALL_PAGE.book.lead}</p>
          </div>
          {/* Wide enough for the calendar and its times side by side. */}
          <BeamFrame className="mx-auto mt-10 max-w-5xl overflow-hidden bg-white p-0 sm:p-0">
            <BookingCalendar />
          </BeamFrame>
        </div>
      </section>
    </>
  );
}
