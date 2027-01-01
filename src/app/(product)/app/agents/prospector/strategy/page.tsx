import { forward, type PageQuery } from "@/lib/app/forward";

/** Prospector's Playbook has an address that matches its name now (docs/glossary.md). The proxy sends old links on first. */
export default function Page({ searchParams }: { searchParams: PageQuery }) {
  return forward("/app/agents/prospector/playbook", searchParams);
}
