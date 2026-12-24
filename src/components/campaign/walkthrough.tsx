"use client";

/**
 * The longer sales video (src/lib/demo/video.ts AI_TEAM_WALKTHROUGH), for visitors who want more than the film at the
 * top. Its player loads only when the section comes near the screen, and its events say `walkthrough`, so they never
 * mix with the film's.
 */
import { WelcomeVideo } from "@/components/media/welcome-video";
import { WhenNear } from "@/components/media/when-near";
import { WALKTHROUGH } from "@/lib/campaign/ai-team";
import { trackCampaign } from "@/lib/campaign/analytics";
import { AI_TEAM_WALKTHROUGH } from "@/lib/demo/video";
import type { WatchMark } from "@/lib/media/watch";

import { BookingCta } from "./cta";

const video = "walkthrough";
const started = () => trackCampaign("ai_team_video_started", { video });
const progress = (percent: WatchMark) => trackCampaign("ai_team_video_progress", { video, percent: `${percent}` });
const completed = () => trackCampaign("ai_team_video_completed", { video });

export function WalkthroughSection() {
  if (AI_TEAM_WALKTHROUGH.kind === "none") return null;
  return (
    <section id={WALKTHROUGH.id} aria-labelledby={`${WALKTHROUGH.id}-title`} className="scroll-mt-24 px-4 pb-16 sm:px-6 sm:pb-24 lg:px-8">
      <div className="mx-auto max-w-[1240px] rounded-3xl border border-[#e7e1fb] bg-white p-5 shadow-[0_30px_80px_-55px_rgba(81,38,199,0.55)] sm:p-8 lg:p-10">
        <div className="grid items-center gap-8 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] lg:gap-12">
          <div className="min-w-0">
            <p className="inline-flex items-center gap-2 rounded-full border border-[#e2d9ff] bg-[#eee8ff] px-3 py-1 text-xs font-semibold text-[#5126c7]">
              <span aria-hidden className="size-1.5 rounded-full bg-[#6838ef]" />
              {WALKTHROUGH.label}
            </p>
            <h2 id={`${WALKTHROUGH.id}-title`} className="mt-4 font-heading text-[26px] leading-[1.12] tracking-[-0.02em] text-strong text-balance sm:text-[34px]">
              {WALKTHROUGH.headline}
            </h2>
            <p className="mt-4 text-[15px] leading-relaxed text-muted-foreground sm:text-base">{WALKTHROUGH.copy}</p>
            <div className="mt-6 hidden lg:block">
              <BookingCta position="walkthrough" />
            </div>
          </div>
          <WhenNear>
            <WelcomeVideo source={AI_TEAM_WALKTHROUGH} onStart={started} onProgress={progress} onComplete={completed} fallback={null} />
          </WhenNear>
          <BookingCta position="walkthrough" className="w-full sm:w-auto sm:justify-self-start lg:hidden" />
        </div>
      </div>
    </section>
  );
}
