"use client";

/**
 * The two Recruiter videos on /recruiter (src/lib/demo/video.ts), with the page's own consented events: the
 * 90-second film under the headline, and Malik's longer one further down for visitors who want more detail. That
 * second player loads only when its section comes near the screen. `video` in each event says which one it was.
 */
import { WelcomeVideo } from "@/components/media/welcome-video";
import { WhenNear } from "@/components/media/when-near";
import { RECRUITER_FILM, RECRUITER_WALKTHROUGH } from "@/lib/demo/video";
import { trackRecruiter } from "@/lib/recruiter-offer/analytics";

const film = { onStart: () => trackRecruiter("recruiter_video_started", { video: "film" }), onComplete: () => trackRecruiter("recruiter_video_completed", { video: "film" }) };
const walkthrough = { onStart: () => trackRecruiter("recruiter_video_started", { video: "walkthrough" }), onComplete: () => trackRecruiter("recruiter_video_completed", { video: "walkthrough" }) };

export function RecruiterVideo() {
  return <WelcomeVideo source={RECRUITER_FILM} fallback={null} {...film} />;
}

export function RecruiterWalkthrough() {
  return (
    <WhenNear>
      <WelcomeVideo source={RECRUITER_WALKTHROUGH} fallback={null} {...walkthrough} />
    </WhenNear>
  );
}
