import { forward, type PageQuery } from "@/lib/app/forward";

/** Performance is Results now (Marketing released December 5, 2026). Old links land there. */
export default function Page({ searchParams }: { searchParams: PageQuery }) {
  return forward("/app/agents/marketing/results", searchParams);
}
