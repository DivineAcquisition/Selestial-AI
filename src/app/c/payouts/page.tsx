import type { Metadata } from "next";

import { PayoutsReturn } from "@/components/cleaner/payout-setup";

export const metadata: Metadata = { title: "Payout setup" };

/** Where Stripe sends a contractor back to. It carries no link and proves nothing: their own link asks Stripe where they stand. */
export default async function Page({ searchParams }: { searchParams: Promise<{ [key: string]: string | string[] | undefined }> }) {
  return <PayoutsReturn again={(await searchParams).again !== undefined} />;
}
