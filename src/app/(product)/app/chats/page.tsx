import { redirect } from "next/navigation";

import { movedHistory } from "@/lib/app/chat/moved";
import type { PageQuery } from "@/lib/app/forward";

/** Where "All chats" was. Every conversation is in Chat's own list now. */
export default async function Page({ searchParams }: { searchParams: PageQuery }) {
  redirect(movedHistory(await searchParams));
}
