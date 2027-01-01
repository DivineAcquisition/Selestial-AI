import type { Metadata } from "next";

import { ContinueBid } from "@/components/app/sales/continue-bid";

export const metadata: Metadata = { title: "Continue your bid · Sales" };

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { key } = await searchParams;
  return <ContinueBid handoff={typeof key === "string" ? key : ""} />;
}
