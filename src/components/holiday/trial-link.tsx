"use client";

import type { ReactNode } from "react";

import { trackCampaign } from "@/lib/campaign/analytics";
import { trackFounding } from "@/lib/founding/analytics";

/**
 * "Start your free trial": a plain link to sign-up on the app host, measured on the page it was clicked on. The
 * click is analytics only; the trial is counted on the server once it runs (StartTrial, convex/acquisition.ts).
 */
export function TrialLink({ href, page, position, className, children }: { href: string; page: "ai_team" | "founding"; position: string; className?: string; children: ReactNode }) {
  return (
    <a
      href={href}
      data-holiday-cta={position}
      onClick={() => (page === "ai_team" ? trackCampaign("ai_team_trial_clicked", { position }) : trackFounding("founding_trial_selected", position))}
      className={className}
    >
      {children}
    </a>
  );
}
