import { redirect } from "next/navigation";

import { movedChat } from "@/lib/app/chat/moved";
import type { PageQuery } from "@/lib/app/forward";

/** Where agent chat was: `?agent=`, `?thread=` and `?draft=` still open the same agent, conversation or words, in Chat. */
export default async function Page({ searchParams }: { searchParams: PageQuery }) {
  redirect(movedChat(await searchParams));
}
