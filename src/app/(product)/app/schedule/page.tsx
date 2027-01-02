import { forward, type PageQuery } from "@/lib/app/forward";
import { linkTo } from "@/lib/app/navigation-helpers";

/** The schedule is Dispatch › Schedule now. Old links and bookmarks land there. */
export default function Page({ searchParams }: { searchParams: PageQuery }) {
  return forward(linkTo("dispatch.schedule") ?? "/app", searchParams);
}
