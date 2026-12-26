import Link from "next/link";

import { BlurFade } from "@/components/ui/blur-fade";
import type { PublicTrust } from "@/lib/trust/public";
import { PromiseDrawing } from "@/components/art/promises";
import { marketingLead, marketingPageGutter, marketingSectionTitle, marketingShell } from "@/lib/marketing/ui";
import { cn } from "@/lib/utils";

/** Which verified claim backs each card. A card appears only when its claim is verified and public. */
const CARDS = [
  { area: "permissions", title: "You hold the keys" },
  { area: "access", title: "Your records stay yours" },
  { area: "audit", title: "Every step is kept" },
  { area: "messaging", title: "People can say stop" },
] as const;

/**
 * "Your business. Your rules. Clear accountability." Each card's sentence is the published claim
 * itself, so the landing page can never say more than the evidence behind it.
 */
export function TrustSection({ trust }: { trust: PublicTrust }) {
  const cards = CARDS.flatMap((card) => {
    const claim = trust.claims.find((row) => row.area === card.area);
    return claim ? [{ ...card, text: claim.text }] : [];
  });
  return (
    <section id="trust" aria-labelledby="trust-title" className={cn(marketingPageGutter, "scroll-mt-24 overflow-x-clip border-t border-border bg-[linear-gradient(180deg,#f8f9fc_0%,#f3efff_100%)] py-20 sm:py-28")}>
      <BlurFade inView offset={12} blur="2px" duration={0.55} className={marketingShell}>
        <div className="text-center">
          <h2 id="trust-title" className={cn(marketingSectionTitle, "mx-auto")}>
            Your business. Your rules. Clear accountability.
          </h2>
          <p className={cn(marketingLead, "mx-auto mt-4")}>What Selestial can access, what you authorize, and how people’s information is handled.</p>
        </div>
        {cards.length > 0 ? (
          // Drawn as one line: each promise's picture runs into the next, and off both sides of the page.
          <ul className={cn("mt-12 grid gap-y-8 sm:gap-y-10", cards.length === 4 ? "lg:grid-cols-4" : cards.length === 3 ? "lg:grid-cols-3" : "lg:grid-cols-2")}>
            {cards.map((card, index) => (
              <li key={card.area} className="flex items-center gap-5 lg:block">
                <PromiseDrawing promise={card.area} first={index === 0} last={index === cards.length - 1} className="w-[42%] max-w-[15rem] shrink-0 lg:w-full lg:max-w-none" />
                <div className="min-w-0 lg:px-6 lg:pt-6 lg:text-center">
                  <h3 className="font-display text-xl leading-tight font-semibold tracking-[-0.02em] text-strong sm:text-2xl">{card.title}</h3>
                  <p className="mt-2 text-[15px] leading-relaxed text-muted-foreground">{card.text}</p>
                </div>
              </li>
            ))}
          </ul>
        ) : null}
        <div className="mt-12 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-center">
          <Link href="/security" className="icon-gradient inline-flex h-12 items-center justify-center rounded-lg border border-[#5126c7]/40 px-6 text-[15px] font-semibold shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_10px_28px_-12px_rgba(104,56,239,0.8)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef]">
            Explore security &amp; privacy
          </Link>
          <Link href="/security/review" className="inline-flex h-12 items-center justify-center glass-button rounded-lg px-6 text-[15px] font-semibold text-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef]">
            Ask a security question
          </Link>
        </div>
      </BlurFade>
    </section>
  );
}
