import { forward, type PageQuery } from "@/lib/app/forward";

/** A promotion is a campaign's offer now (Marketing released December 5, 2026). Old links land on the offers view. */
export default function Page({ searchParams }: { searchParams: PageQuery }) {
  return forward("/app/agents/marketing/campaigns?view=offers", searchParams);
}
