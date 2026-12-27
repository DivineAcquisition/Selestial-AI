import type { Metadata } from "next";

import { MovedHistory } from "@/components/app/chat/hub/screens";
import { returnPath } from "@/lib/app/chat/links";

export const metadata: Metadata = { title: "Chat" };

/** Where "All chats" was. Every conversation is in Chat's own list now. */
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { return: back } = await searchParams;
  return <MovedHistory back={returnPath(typeof back === "string" ? back : null)} />;
}
