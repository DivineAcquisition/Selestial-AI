import { permanentRedirect } from "next/navigation";

import { CALL_BOOK_ID, CALL_PATH } from "@/lib/acquisition/content";

/**
 * Book a call now lives on the acquisition landing page, beside the sales video, so there is one calendar and one
 * transition rule (iClosed, then GoHighLevel; docs/sales/acquisition.md). Every "Book a call" link on the site still
 * points here and arrives at the calendar, keeping its campaign parameters.
 */
export default async function BookCallPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(await searchParams)) {
    for (const item of Array.isArray(value) ? value : value === undefined ? [] : [value]) params.append(key, item);
  }
  const query = params.toString();
  permanentRedirect(`${CALL_PATH}${query ? `?${query}` : ""}#${CALL_BOOK_ID}`);
}
