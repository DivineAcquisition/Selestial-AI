import { Suspense } from "react";

import { ConsentControls } from "@/components/consent/banner";
import { Trackers } from "@/components/consent/trackers";
import { AnnouncementBar } from "@/components/marketing/announcement-bar";
import { SiteFooter, SiteHeader, SkipToContent } from "@/components/marketing/chrome";
import { trackingTools } from "@/lib/consent/tools";
import type { PublicTrust } from "@/lib/trust/public";

/** The operator line for the footer, only when both name and address are verified. */
export function footerEntity(trust: PublicTrust) {
  return trust.settings.legalEntity ? { name: trust.settings.legalEntity, address: trust.settings.mailingAddress } : null;
}

/**
 * Every public page: header, content, footer with the trust and legal links, and the cookie controls.
 * The optional tools are listed here but load only after a choice allows them (src/lib/consent).
 */
export function PublicPage({ trust, onHome = false, offer, children }: { trust: PublicTrust; onHome?: boolean; /** The product the page offers: sends Meta's ViewContent, like the access host's pages. */ offer?: "platform" | "recruiter"; children: React.ReactNode }) {
  const tools = trackingTools();
  return (
    <>
      <SkipToContent />
      <AnnouncementBar />
      <SiteHeader onHome={onHome} />
      <main id="content">{children}</main>
      <SiteFooter entity={footerEntity(trust)} />
      <ConsentControls tools={tools} />
      <Suspense fallback={null}>
        <Trackers tools={tools} offer={offer} />
      </Suspense>
    </>
  );
}
