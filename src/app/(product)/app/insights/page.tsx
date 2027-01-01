import { forward, type PageQuery } from "@/lib/app/forward";

/** The interim Reports page became Performance at /app/reports (December 18, 2026). Old links land there with their query. */
export default function Page({ searchParams }: { searchParams: PageQuery }) {
  return forward("/app/reports", searchParams);
}
