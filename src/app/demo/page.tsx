import type { Metadata } from "next";

import { TrackedDemoVideo } from "@/components/demo/tracked-demo-video";
import { PublicPage } from "@/components/trust/public-page";
import { marketingLead, marketingPageGutter, marketingSectionTitle } from "@/lib/marketing/ui";
import { loadPublicTrust } from "@/lib/trust/public";
import { sectionLabel } from "@/lib/ui";
import { cn } from "@/lib/utils";

import { parseContactId } from "../../../convex/lib/demoVideo/intervals";

/**
 * Public demo video for booked-call nurture links: /demo?cid={{contact.id}}.
 * Missing or invalid cid still plays the video; nothing is recorded. Never indexed.
 * /demo/confirmed and /demo/confirmation are unchanged.
 */
export const metadata: Metadata = {
  title: "Selestial demo",
  robots: { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false } },
  referrer: "no-referrer",
};

export const dynamic = "force-dynamic";

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? undefined : value);

export default async function DemoVideoPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const cid = parseContactId(first(params.cid));
  const trust = await loadPublicTrust();
  return (
    <PublicPage trust={trust}>
      <div className={cn(marketingPageGutter, "pb-20 pt-10 sm:pb-28 sm:pt-16")}>
        <div className="mx-auto max-w-4xl">
          <p className={cn(sectionLabel)}>Selestial</p>
          <h1 className={cn(marketingSectionTitle, "mt-3")}>Watch the demo</h1>
          <p className={cn(marketingLead, "mt-4")}>A short walkthrough of Selestial for cleaning companies. Press play when you are ready.</p>
          <div className="mt-8 overflow-hidden glass-card rounded-2xl p-2 sm:p-3">
            <TrackedDemoVideo cid={cid} />
          </div>
        </div>
      </div>
    </PublicPage>
  );
}
