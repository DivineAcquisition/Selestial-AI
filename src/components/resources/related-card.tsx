import Link from "next/link";

import { AgentBust, agentWash } from "@/components/app/agent-panel";
import { ArrowRight } from "@/components/icons";
import { resourcePath, type Resource } from "@/lib/resources/content";

/** A link to one free resource, on its agent's colors. */
export function RelatedCard({ resource }: { resource: Resource }) {
  return (
    <Link href={resourcePath(resource.id)} className="group relative isolate flex min-h-40 items-stretch overflow-hidden rounded-3xl focus-visible:outline-3 focus-visible:outline-offset-3 focus-visible:outline-[#6838ef]" style={agentWash(resource.agent)}>
      <span className="grid flex-1 content-between gap-4 p-5 pe-0 sm:p-6 sm:pe-0">
        <span className="font-heading text-[1.4rem] leading-tight font-semibold tracking-tight text-balance">{resource.name}</span>
        <span className="inline-flex items-center gap-1.5 text-[15px] font-semibold">
          Open it
          <ArrowRight className="size-4 motion-safe:transition-transform motion-safe:group-hover:translate-x-1" aria-hidden />
        </span>
      </span>
      <AgentBust agent={resource.agent} className="h-32 self-end sm:h-36" />
    </Link>
  );
}
