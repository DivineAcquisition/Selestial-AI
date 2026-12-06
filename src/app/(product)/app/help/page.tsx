import type { Metadata } from "next";

import { asTab } from "@/components/app/help/tabs";
import { HelpWorkspace } from "@/components/app/help/workspace";

export const metadata: Metadata = { title: "Help & Support" };

/** Help & Support, full size (docs/support/00-architecture.md). `?tab=` opens one of its four entries. */
export default async function Page({ searchParams }: { searchParams: Promise<{ tab?: string | string[]; area?: string | string[] }> }) {
  const params = await searchParams;
  const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);
  return <HelpWorkspace tab={asTab(one(params.tab))} area={one(params.area)} />;
}
