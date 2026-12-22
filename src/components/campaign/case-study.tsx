"use client";

/**
 * The customer story straight after the booking section (src/lib/campaign/ai-team.ts CASE_STUDY). Renders nothing unless the
 * story is approved. The testimonial is a 9:16 phone video: shown at its own shape in a narrow column, never
 * stretched to 16:9, and its player loads only when the section comes near the screen.
 */
import { useEffect, useRef, useState } from "react";

import { WelcomeVideo } from "@/components/media/welcome-video";
import { CASE_STUDY, caseStudyHeadline, type CaseStudy } from "@/lib/campaign/ai-team";
import { cn } from "@/lib/utils";

const gutter = "px-4 sm:px-6 lg:px-8";

export function CaseStudySection({ study = CASE_STUDY }: { study?: CaseStudy }) {
  if (!study.approved) return null;
  const { story } = study;
  const hasStory = story.paragraphs.length > 0 || story.href !== null;
  return (
    <section id="case-study" aria-labelledby="case-study-title" className={cn(gutter, "scroll-mt-24 pb-16 sm:pb-24")}>
      <div className="mx-auto max-w-[1240px] rounded-3xl border border-[#e7e1fb] bg-white p-5 shadow-[0_30px_80px_-55px_rgba(81,38,199,0.55)] sm:p-8 lg:p-10">
        <div className="grid items-center gap-8 md:grid-cols-[minmax(0,1fr)_minmax(0,300px)] lg:grid-cols-[minmax(0,1fr)_340px] lg:gap-14">
          <div className="min-w-0">
            <p className="inline-flex items-center gap-2 rounded-full border border-[#e2d9ff] bg-[#eee8ff] px-3 py-1 text-xs font-semibold text-[#5126c7]">
              <span aria-hidden className="size-1.5 rounded-full bg-[#6838ef]" />
              {study.label}
            </p>
            <h2 id="case-study-title" className="mt-4 max-w-2xl font-heading text-[26px] leading-[1.12] tracking-[-0.02em] text-strong text-balance sm:text-[34px]">
              {caseStudyHeadline(study)}
            </h2>
            <dl className="mt-6 grid max-w-xl grid-cols-2 gap-3">
              {study.stats.map((stat) => (
                <div key={stat.label} className="flex flex-col gap-1.5 rounded-2xl border border-[#ece6fd] bg-[#f8f9fc] px-4 py-3.5">
                  <dt className="text-[12.5px] leading-snug text-muted-foreground">{stat.label}</dt>
                  <dd className="order-first font-heading text-[28px] leading-none tracking-[-0.02em] text-[#5126c7] sm:text-[32px]">{stat.value}</dd>
                </div>
              ))}
            </dl>
            <figure className="mt-6 max-w-2xl">
              <blockquote className="border-l-2 border-[#6838ef]/40 pl-4 text-[15.5px] leading-relaxed text-strong sm:text-[16.5px]">“{study.quote}”</blockquote>
              <figcaption className="mt-3 pl-4 text-sm text-muted-foreground">
                <span className="font-semibold text-strong">{study.person}</span>, {study.role}, {study.business}
              </figcaption>
            </figure>
            {hasStory ? (
              story.paragraphs.length ? (
                <details className="mt-5 max-w-2xl rounded-xl border border-border bg-[#fcfcfe] px-4 py-3 text-[15px]">
                  <summary className="cursor-pointer font-medium text-[#5126c7] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef]">{story.label}</summary>
                  <div className="mt-2 grid gap-2 leading-relaxed text-muted-foreground">
                    {story.paragraphs.map((paragraph, index) => (
                      <p key={index}>{paragraph}</p>
                    ))}
                  </div>
                </details>
              ) : (
                <a href={story.href ?? undefined} className="mt-5 inline-block text-sm font-medium text-[#5126c7] underline-offset-4 hover:underline">
                  {story.label} →
                </a>
              )
            ) : null}
            <p className="mt-5 max-w-2xl text-xs leading-relaxed text-muted-foreground">{study.disclaimer}</p>
          </div>
          <div data-case-study-video className="mx-auto w-full max-w-[300px] md:max-w-none">
            <WhenNear>
              <WelcomeVideo source={study.video} fallback={null} />
            </WhenNear>
          </div>
        </div>
      </div>
    </section>
  );
}

/** Mounts its children (the player and its scripts) once the box is within a screen of the viewport. Holds 9:16 until then. */
function WhenNear({ children }: { children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const el = box.current;
    if (!el || near) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setNear(true);
    }, { rootMargin: "100% 0px" });
    observer.observe(el);
    return () => observer.disconnect();
  }, [near]);
  return (
    <div ref={box}>
      {near ? children : <div aria-hidden className="aspect-[9/16] w-full rounded-2xl border border-border bg-[radial-gradient(120%_80%_at_30%_0%,#eee8ff_0%,#f8f9fc_70%)]" />}
    </div>
  );
}
