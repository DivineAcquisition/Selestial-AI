import type { Metadata } from "next";

import { Questions } from "@/components/marketing/sections";
import { PricingExperience } from "@/components/pricing/pricing";
import { JsonLd } from "@/components/seo/json-ld";
import { PublicPage } from "@/components/trust/public-page";
import { SITE_ORIGIN } from "@/lib/constants";
import { hostMap } from "@/lib/hosts";
import { PRICING } from "@/lib/marketing/content";
import { marketingPageGutter, marketingSectionTitle, marketingShell } from "@/lib/marketing/ui";
import { loadPricingView } from "@/lib/pricing/load";
import { PRICING_PATH } from "@/lib/pricing/paths";
import { saleOf } from "@/lib/pricing/sale";
import { faqPage, software, webPage } from "@/lib/seo/structured-data";
import { loadPublicTrust } from "@/lib/trust/public";
import { sectionLabel } from "@/lib/ui";
import { cn } from "@/lib/utils";

const PRICING_DESCRIPTION = "Plans built around how much of your cleaning business you want to delegate, with Enterprise for multi-location operations.";

export const metadata: Metadata = {
  title: "Pricing",
  description: PRICING_DESCRIPTION,
  alternates: { canonical: PRICING_PATH },
};

/** Which plans are open, and the offers in force, are read from the backend every five minutes. */
export const revalidate = 300;

export default async function PricingPage() {
  const [trust, view] = await Promise.all([loadPublicTrust(), loadPricingView()]);
  const origin = hostMap(process.env).public ?? SITE_ORIGIN;
  const url = `${origin}${PRICING_PATH}`;
  return (
    <PublicPage trust={trust} offer="platform" sale={saleOf(view)}>
      <JsonLd graph={[webPage(url, origin, { name: "Selestial pricing", description: PRICING_DESCRIPTION }), software(origin, view), faqPage(url, PRICING.faqs)]} />
      <div className={cn(marketingPageGutter, "relative isolate pt-12 pb-20 sm:pt-20 sm:pb-28")}>
        <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 -z-10 mx-auto h-[420px] max-w-5xl rounded-full bg-[radial-gradient(closest-side,rgba(104,56,239,0.14),transparent)] blur-2xl" />
        <div className={marketingShell}>
          <PricingExperience view={view} />
          <section aria-labelledby="pricing-questions" className="mx-auto mt-20 max-w-3xl">
            <p className={sectionLabel}>{PRICING.faqEyebrow}</p>
            <h2 id="pricing-questions" className={cn(marketingSectionTitle, "mt-3")}>
              {PRICING.faqHeadline}
            </h2>
            <div className="mt-8">
              <Questions items={PRICING.faqs} />
            </div>
            <div className="mt-6 grid gap-1.5 text-sm text-muted-foreground">
              <p>{PRICING.usageNote}</p>
              <p>{PRICING.services}</p>
            </div>
          </section>
        </div>
      </div>
    </PublicPage>
  );
}
