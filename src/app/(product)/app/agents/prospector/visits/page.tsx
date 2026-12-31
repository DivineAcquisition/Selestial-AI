import { forward, type PageQuery } from "@/lib/app/forward";

/** Visits are a view of Accounts, the one list of businesses (docs/prospector/06-calls-and-visits.md). */
export default function Page({ searchParams }: { searchParams: PageQuery }) {
  return forward("/app/agents/prospector/accounts?view=visit", searchParams);
}
