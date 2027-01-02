import { forward, type PageQuery } from "@/lib/app/forward";

/** Records became two pages: Clients, and Cleaners. Old links land on the first. */
export default function Page({ searchParams }: { searchParams: PageQuery }) {
  return forward("/app/clients", searchParams);
}
