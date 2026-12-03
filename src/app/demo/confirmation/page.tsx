import { redirect } from "next/navigation";

/**
 * /demo/confirmation is not a page: it's the address iClosed's confirmation redirect was set to. It forwards, on the
 * server and before anything renders, to the real pre-call page /demo/confirmed with the same query, which keeps only
 * iClosed's opaque ids and times and drops the invitee's name, email and phone (src/app/demo/confirmed/page.tsx).
 * No-store, no-referrer and noindex like /demo/confirmed (src/proxy.ts); never tracked (src/lib/consent/pages.ts).
 */
export const dynamic = "force-dynamic";

export default async function DemoConfirmationAlias({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(await searchParams)) {
    for (const item of Array.isArray(value) ? value : value === undefined ? [] : [value]) query.append(key, item);
  }
  const text = query.toString();
  redirect(`/demo/confirmed${text ? `?${text}` : ""}`);
}
