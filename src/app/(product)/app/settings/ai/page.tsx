import { forward, type PageQuery } from "@/lib/app/forward";

/** AI & usage is part of Plan & Usage now: the AI feature switches sit on its Usage tab. Old links land there. */
export default function Page({ searchParams }: { searchParams: PageQuery }) {
  return forward("/app/settings/billing?tab=usage#ai-features", searchParams);
}
