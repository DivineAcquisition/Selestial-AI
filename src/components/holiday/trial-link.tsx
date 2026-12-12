"use client";

import type { ReactNode } from "react";

import { trackCampaign } from "@/lib/campaign/analytics";
import { trackFounding } from "@/lib/founding/analytics";

/**
 * "Start your free trial": a plain link to sign-up on the app host, measured on the page it was clicked on. The
 * click is analytics only; the trial is counted on the server once it runs (StartTrial, convex/acquisition.ts).
 */
export function TrialLink({ href, page, position, className, children }: { href: string; page: "ai_team" | "founding" | "site"; position: string; className?: string; children: ReactNode }) {
  return (
    <a
      href={href}
      data-holiday-cta={position}
      // The main site measures its links by data-cta-position, as its other calls to action do.
      data-cta-position={page === "site" ? position : undefined}
      onClick={() => (page === "ai_team" ? trackCampaign("ai_team_trial_clicked", { position }) : page === "founding" ? trackFounding("founding_trial_selected", position) : undefined)}
      className={className}
    >
      {children}
    </a>
  );
}
