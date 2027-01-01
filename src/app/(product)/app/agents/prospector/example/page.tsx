import { forward, type PageQuery } from "@/lib/app/forward";

/** The example is the first part of "How a campaign works". */
export default function Page({ searchParams }: { searchParams: PageQuery }) {
  return forward("/app/agents/prospector/guide", searchParams);
}
