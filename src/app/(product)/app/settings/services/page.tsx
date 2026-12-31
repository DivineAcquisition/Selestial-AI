import { forward, type PageQuery } from "@/lib/app/forward";

/** Services moved out of Settings into Company › Services, the one catalog. Old links land there. */
export default function Page({ searchParams }: { searchParams: PageQuery }) {
  return forward("/app/services", searchParams);
}
