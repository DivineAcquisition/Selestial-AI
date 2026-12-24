"use client";

/**
 * The product film (src/lib/demo/video.ts AI_TEAM_VSL), right under the hero's headline. Never autoplays; its start,
 * watch time and completion are supporting signals only (src/lib/campaign/analytics.ts), never a conversion.
 */
import { AgentMark } from "@/components/marketing/agent-mark";
import { WelcomeVideo } from "@/components/media/welcome-video";
import { BOOKING, BURDEN } from "@/lib/campaign/ai-team";
import { trackCampaign, trackVideoWatched } from "@/lib/campaign/analytics";
import { AI_TEAM_VSL } from "@/lib/demo/video";

const started = () => trackVideoWatched("started");
const completed = () => trackCampaign("ai_team_video_completed", { video: "film" });

export function CampaignVsl() {
  return <WelcomeVideo source={AI_TEAM_VSL} onStart={started} onProgress={trackVideoWatched} onComplete={completed} fallback={<VideoPreview />} />;
}

/** The unpublished state if the campaign video is ever unset: honest, no play button, no borrowed footage. */
function VideoPreview() {
  return (
    <div role="note" aria-label={BOOKING.preview.label} className="relative grid aspect-video w-full place-items-center overflow-hidden rounded-2xl border border-[#e7e1fb] bg-[radial-gradient(120%_90%_at_20%_0%,#eee8ff_0%,#f8f9fc_55%,#ffffff_100%)] p-5">
      <div className="relative grid max-w-md justify-items-center gap-4 text-center">
        <div className="flex -space-x-2">
          {BURDEN.cards.map((card) => (
            <span key={card.agent} className="rounded-full ring-4 ring-white">
              <AgentMark id={card.agent} size="lg" />
            </span>
          ))}
        </div>
        <span className="inline-flex items-center gap-2 rounded-full border border-[#e2d9ff] bg-white px-3 py-1 text-xs font-semibold text-[#5126c7]">{BOOKING.preview.label}</span>
        <p className="text-sm leading-relaxed text-muted-foreground sm:text-[15px]">{BOOKING.preview.body}</p>
      </div>
    </div>
  );
}
