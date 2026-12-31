import { forward, type PageQuery } from "@/lib/app/forward";

/** Buildings has its own place in the sidebar and its own address. */
export default function Page({ searchParams }: { searchParams: PageQuery }) {
  return forward("/app/buildings", searchParams);
}
