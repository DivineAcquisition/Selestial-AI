import "server-only";

import { ConvexHttpClient } from "convex/browser";

import { convexUrl } from "@/lib/app/config";

import { api } from "../../../convex/_generated/api";
import type { PublicFoundingStatus } from "../../../convex/founding";
import type { PublicPricing } from "../../../convex/subscriptions";
import { pricingView, type PricingView } from "./view";

async function read<T>(work: (client: ConvexHttpClient) => Promise<T>): Promise<T | null> {
  const url = convexUrl();
  if (!url) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work(new ConvexHttpClient(url)),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("timed out")), 4000);
      }),
    ]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The pricing page's data, read from the backend with the web server's own clock: which plans are shown and how, the
 * public prices, and the offers in force. Unreachable means the code defaults and no offer: nothing is made up.
 */
export async function loadPricingView(): Promise<PricingView> {
  const [pricing, status] = await Promise.all([read<PublicPricing>((client) => client.query(api.subscriptions.pricing, {})), read<PublicFoundingStatus>((client) => client.query(api.founding.status, {}))]);
  return pricingView(pricing, status, Date.now());
}
