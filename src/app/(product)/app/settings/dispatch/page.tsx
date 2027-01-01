import { forward, type PageQuery } from "@/lib/app/forward";

/** Dispatch's rules have one editor: its Playbook, in the Dispatch workspace. Old links land there. */
export default function Page({ searchParams }: { searchParams: PageQuery }) {
  return forward("/app/agents/dispatch/playbook", searchParams);
}
