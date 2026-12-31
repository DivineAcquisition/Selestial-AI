import { forward, type PageQuery } from "@/lib/app/forward";

/** The decision queue is Approvals now. Old links land there. */
export default function Page({ searchParams }: { searchParams: PageQuery }) {
  return forward("/app/approvals", searchParams);
}
