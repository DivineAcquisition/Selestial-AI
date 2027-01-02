import { forward, type PageQuery } from "@/lib/app/forward";

/** The AI Team page is retired. Agent permissions and pause are in Settings. */
export default function Page({ searchParams }: { searchParams: PageQuery }) {
  return forward("/app/settings", searchParams);
}
