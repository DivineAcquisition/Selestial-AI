"use client";

/** The Recruiter video on /recruiter (src/lib/demo/video.ts RECRUITER_VIDEO), with the page's own consented events. */
import { WelcomeVideo } from "@/components/media/welcome-video";
import { RECRUITER_VIDEO } from "@/lib/demo/video";
import { trackRecruiter } from "@/lib/recruiter-offer/analytics";

export function RecruiterVideo() {
  return <WelcomeVideo source={RECRUITER_VIDEO} fallback={null} onStart={() => trackRecruiter("recruiter_video_started")} onComplete={() => trackRecruiter("recruiter_video_completed")} />;
}
