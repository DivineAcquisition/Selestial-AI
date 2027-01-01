import { ConsentControls } from "@/components/consent/banner";
import { BOOK_PAGE, BOOKING_ANCHOR, HERO } from "@/lib/campaign/ai-team";
import { ACCESS_HOME_PATH, hostMap, hrefFor } from "@/lib/hosts";

import { CalendarPanel } from "./booking";
import { CampaignHeader } from "./header";
import { CampaignFooter } from "./page";

/**
 * The access host's /book-a-call: the iClosed calendar on its own, for links that need a booking page (the
 * campaign page, ads that point straight at booking). After booking, iClosed sends the visitor
 * to the one pre-call page, www.selestial.io/demo/confirmed.
 */
export function AccessBookPage({ tools = [] }: { tools?: import("@/lib/consent/tools").TrackingTool[] }) {
  const home = hrefFor(ACCESS_HOME_PATH, hostMap(process.env));
  return (
    <div data-site-glass className="glass-canvas site-headlines min-h-dvh text-strong">
      <a href="#content" className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[60] focus:rounded-lg focus:bg-[#6838ef] focus:px-3.5 focus:py-2 focus:text-sm focus:text-white">
        Skip to content
      </a>
      <CampaignHeader />
      <ConsentControls tools={tools} />
      <main id="content" className="relative isolate -mt-[72px] px-4 pt-28 pb-16 sm:-mt-[76px] sm:px-6 sm:pt-32 lg:px-8">
        <div aria-hidden className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(60%_45%_at_20%_0%,rgba(104,56,239,0.12),transparent_70%)]" />
        <div className="mx-auto grid max-w-[1100px] gap-8 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] lg:items-start">
          <div className="lg:sticky lg:top-28">
            <p className="inline-flex items-center gap-2 rounded-full border border-[#e2d9ff] bg-white px-3 py-1 text-[11px] font-semibold tracking-[0.16em] text-[#5126c7] uppercase">
              <span aria-hidden className="size-1.5 rounded-full bg-[#6838ef]" />
              {BOOK_PAGE.eyebrow}
            </p>
            <h1 className="mt-5 font-heading text-[32px] leading-[1.08] font-semibold tracking-[-0.03em] text-balance sm:text-[42px]">{BOOK_PAGE.headline}</h1>
            <p className="mt-4 text-[15.5px] leading-relaxed text-muted-foreground sm:text-[17px]">{BOOK_PAGE.lead}</p>
            <p className="mt-4 text-sm text-muted-foreground">{HERO.transparency}</p>
            <a href={home} className="mt-6 inline-block text-sm font-medium text-[#5126c7] underline-offset-4 hover:underline">
              ← {BOOK_PAGE.back}
            </a>
          </div>
          <section id={BOOKING_ANCHOR} aria-label="Book a call" className="scroll-mt-24">
            <CalendarPanel />
          </section>
        </div>
      </main>
      <CampaignFooter final={false} />
    </div>
  );
}
