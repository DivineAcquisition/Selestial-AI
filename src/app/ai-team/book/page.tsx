import type { Metadata } from "next";
import { Suspense } from "react";

import { AccessBookPage } from "@/components/campaign/book-page";
import { ConsentControls } from "@/components/consent/banner";
import { Trackers } from "@/components/consent/trackers";
import { BOOK_PAGE, META } from "@/lib/campaign/ai-team";
import { trackingTools } from "@/lib/consent/tools";
import { ACCESS_BOOK_PATH, hostMap, hrefFor } from "@/lib/hosts";

export function generateMetadata(): Metadata {
  return {
    title: { absolute: BOOK_PAGE.title },
    description: META.description,
    alternates: { canonical: hrefFor(ACCESS_BOOK_PATH, hostMap(process.env)) },
    robots: { index: false, follow: true },
  };
}

export const revalidate = 300;

export default function AccessBook() {
  const tools = trackingTools();
  return (
    <>
      <AccessBookPage />
      <ConsentControls tools={tools} />
      <Suspense fallback={null}>
        <Trackers tools={tools} offer="platform" />
      </Suspense>
    </>
  );
}
