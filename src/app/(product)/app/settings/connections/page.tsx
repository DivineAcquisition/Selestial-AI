import { forward, type PageQuery } from "@/lib/app/forward";

/** Connections was folded into Settings › Integrations (the owner's decision of November 16, 2026). */
export default function Page({ searchParams }: { searchParams: PageQuery }) {
  return forward("/app/settings/integrations", searchParams);
}
