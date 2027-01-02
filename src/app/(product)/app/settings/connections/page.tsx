import { forward, type PageQuery } from "@/lib/app/forward";

/** Connections was folded into Settings › Connected apps (the owner's decision of November 16, 2026). */
export default function Page({ searchParams }: { searchParams: PageQuery }) {
  return forward("/app/settings/connected-apps", searchParams);
}
