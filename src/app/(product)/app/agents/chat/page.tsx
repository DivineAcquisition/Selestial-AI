import type { Metadata } from "next";

import { MovedChat } from "@/components/app/chat/hub/screens";
import { returnPath } from "@/lib/app/chat/links";

export const metadata: Metadata = { title: "Chat" };

/** Where agent chat was: `?agent=`, `?thread=` and `?draft=` still open the same agent, conversation or words, in Chat. */
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const one = (value: string | string[] | undefined) => (typeof value === "string" && value ? value : null);
  return <MovedChat to={one(params.agent)} thread={one(params.thread)} words={one(params.draft)} back={returnPath(one(params.return))} />;
}
