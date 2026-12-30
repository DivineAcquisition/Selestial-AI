import { Suspense } from "react";

import { ConsentControls } from "@/components/consent/banner";
import { Trackers } from "@/components/consent/trackers";
import { HolidayStrip } from "@/components/holiday/strip";
import { AnnouncementBar } from "@/components/marketing/announcement-bar";
import { SiteFooter, SiteHeader, SkipToContent } from "@/components/marketing/chrome";
import { trackingTools } from "@/lib/consent/tools";
import { TRIAL_SIGNUP_PATH } from "@/lib/holiday/content";
import type { Sale } from "@/lib/marketing/catalog";
import type { PublicTrust } from "@/lib/trust/public";

/** The operator line for the footer, only when both name and address are verified. */
export function footerEntity(trust: PublicTrust) {
  return trust.settings.legalEntity ? { name: trust.settings.legalEntity, address: trust.settings.mailingAddress } : null;
}

/**
 * Every public page: header, content, footer with the trust and legal links, and the cookie controls.
 * The optional tools are listed here but load only after a choice allows them (src/lib/consent).
 */
export function PublicPage({ trust, onHome = false, offer, holiday, sale, children }: { trust: PublicTrust; onHome?: boolean; /** The product the page offers: sends Meta's ViewContent, like the access host's pages. */ offer?: "platform" | "recruiter"; /** The holiday offer while it runs (src/lib/founding/view.ts holidayFrom): its strip takes the announcement's place. */ holiday?: { trialDays: number; endsAt: number } | null; /** The plans on sale now, from a page that read them: the footer then names the same plans. */ sale?: Sale; children: React.ReactNode }) {
  const tools = trackingTools();
  return (
    <div data-site-glass className="glass-canvas min-h-dvh">
      <SkipToContent />
      {holiday ? <HolidayStrip holiday={holiday} signupHref={TRIAL_SIGNUP_PATH} /> : <AnnouncementBar />}
      <SiteHeader onHome={onHome} />
      <main id="content" className="site-headlines">{children}</main>
      <SiteFooter entity={footerEntity(trust)} sale={sale} />
      <ConsentControls tools={tools} />
      <Suspense fallback={null}>
        <Trackers tools={tools} offer={offer} />
      </Suspense>
    </div>
  );
}
