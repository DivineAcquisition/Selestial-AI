import type { Metadata } from "next";

import { GrowthSearch, type CrawlerPolicy } from "@/components/staff/growth/search";
import { CRAWLERS, isProductionDeployment, trainingPolicy } from "@/lib/seo/crawlers";

export const metadata: Metadata = { title: "Search · Growth" };

/** The policy this deployment's robots.txt states: public facts (anyone can read robots.txt), computed on the server. */
function policy(): CrawlerPolicy {
  const training = trainingPolicy(process.env);
  return {
    production: isProductionDeployment(process.env),
    training,
    crawlers: CRAWLERS.map((crawler) => ({ ...crawler, allowed: crawler.purpose !== "training" || training === "allow" })),
  };
}

export default function Page() {
  return <GrowthSearch policy={policy()} origin={process.env.NEXT_PUBLIC_SITE_ORIGIN ?? ""} />;
}
