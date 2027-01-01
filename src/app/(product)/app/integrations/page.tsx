import { forward, type PageQuery } from "@/lib/app/forward";

/** Integrations lives in Settings now (the owner's decision of November 16, 2026). Old links land there. */
export default function Page({ searchParams }: { searchParams: PageQuery }) {
  return forward("/app/settings/connected-apps", searchParams);
}
