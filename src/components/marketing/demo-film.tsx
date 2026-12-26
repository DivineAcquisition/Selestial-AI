"use client";

/** The popup "Watch Demo" opens (./watch-demo.tsx). The film waits for its own play button, like every Selestial video. */
import type { RefObject } from "react";

import { WelcomeVideo } from "@/components/media/welcome-video";
import { Dialog, DialogPopup, DialogTitle } from "@/components/ui/dialog";
import { AI_TEAM_VSL } from "@/lib/demo/video";

export function DemoFilm({ open, onOpenChange, returnTo }: { open: boolean; onOpenChange: (open: boolean) => void; returnTo: RefObject<HTMLElement | null> }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup bottomStickOnMobile={false} finalFocus={returnTo} className="max-w-[min(64rem,calc((100dvh-9rem)*1.7778))]">
        <DialogTitle className="py-4 pr-14 pl-5 leading-tight sm:pl-6">Watch Selestial work</DialogTitle>
        <div className="px-3 pb-3 sm:px-6 sm:pb-6">
          <WelcomeVideo source={AI_TEAM_VSL} fallback={null} />
        </div>
      </DialogPopup>
    </Dialog>
  );
}
