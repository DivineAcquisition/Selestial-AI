import { forward, type PageQuery } from "@/lib/app/forward";

/** Customers & Properties became Clients & Properties on November 18, 2026, labelled Clients since December 3, 2026. Old links keep their search. */
export default function Page({ searchParams }: { searchParams: PageQuery }) {
  return forward("/app/clients", searchParams);
}
