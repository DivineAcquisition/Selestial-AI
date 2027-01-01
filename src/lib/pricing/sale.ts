/**
 * The plans a company can buy now, taken from the view the pricing page draws, for every other page that names a plan or
 * a price (agent pages, comparisons, llms.txt). One read, so two pages can't disagree about what is on sale.
 */
import { PUBLIC_MONTHLY_CENTS, type PublicPricedPlan } from "../../../convex/lib/billing/publicCatalog";
import type { Sale } from "../marketing/catalog";
import type { PricingView } from "./view";

export function saleOf(view: PricingView): Sale {
  return view.cards.flatMap((card) => {
    if (card.cta.kind !== "checkout" || card.price === null || !(card.id in PUBLIC_MONTHLY_CENTS)) return [];
    const { offer } = card;
    const trialDays = offer === null || offer.kind === "none" ? null : offer.trialDays;
    const early = offer?.kind === "early" ? { price: offer.price.text, months: offer.months, places: offer.places } : null;
    return [{ id: card.id as PublicPricedPlan, name: card.name, price: card.price.text, trialDays, early }];
  });
}
