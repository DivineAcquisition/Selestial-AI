import { forward, type PageQuery } from "@/lib/app/forward";

/** All workflows became Workflows, under Company (December 21, 2026). Old links keep everything they named: workflow, agent, revision, record. */
export default function Page({ searchParams }: { searchParams: PageQuery }) {
  return forward("/app/workflows", searchParams);
}
