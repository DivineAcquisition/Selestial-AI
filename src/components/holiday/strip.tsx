import { holidayCopy, holidayLastDay } from "@/lib/holiday/content";
import { cn } from "@/lib/utils";

import { TrialLink } from "./trial-link";

const focusRing = "outline-none focus-visible:ring-2 focus-visible:ring-white/70";

/**
 * The holiday offer as one line across the top of the main site, in place of the announcement, linking to the trial.
 * Shown only while the server says a new company can start it (src/lib/founding/view.ts holidayFrom).
 */
export function HolidayStrip({ holiday, signupHref }: { holiday: { trialDays: number; endsAt: number }; signupHref: string }) {
  const copy = holidayCopy(holiday.trialDays, holiday.endsAt);
  const last = holidayLastDay(holiday.endsAt).replace(/, \d{4}$/, "");
  return (
    <aside aria-label="Holiday offer" className="relative bg-[linear-gradient(90deg,#4a1fc0,#6838ef_55%,#8a5cff)] text-white">
      <div className="mx-auto flex min-h-10 max-w-[1240px] flex-wrap items-center justify-center gap-x-3 gap-y-1 px-4 py-2 text-center text-[13px]">
        <span className="rounded-full bg-white/15 px-2 py-px text-[10px] font-semibold tracking-[0.08em] uppercase ring-1 ring-white/30">Holiday offer</span>
        <span className="hidden font-medium sm:inline">{copy.final}</span>
        <span className="font-medium sm:hidden">
          {holiday.trialDays}-day free trial · ends {last}
        </span>
        <TrialLink href={signupHref} page="site" position="holiday-strip" className={cn("inline-flex items-center gap-1 rounded font-semibold underline decoration-white/50 underline-offset-4 hover:decoration-white", focusRing)}>
          {copy.cta}
          <span aria-hidden>→</span>
        </TrialLink>
      </div>
    </aside>
  );
}
