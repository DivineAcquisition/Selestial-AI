import Link from "next/link";

import { AgentBust, agentSoft, agentWash } from "@/components/app/agent-panel";
import { ArrowRight } from "@/components/icons";
import { Caddy, CoveredDay, PriceHouse, PriceTower, RoomHouse, SignedPaper, TwoWeeks } from "@/components/resources/art";
import { marketingPageGutter, marketingShell } from "@/lib/marketing/ui";
import { BID_EXAMPLE, bidFor, bidWorking } from "@/lib/resources/bid";
import { resourcePath, RESOURCES_HUB, resourcesByJob, type Resource, type ResourceId } from "@/lib/resources/content";
import { FOLLOW_UPS } from "@/lib/resources/follow-up";
import { EXAMPLE, priceFor, workingFor } from "@/lib/resources/price";
import { cn } from "@/lib/utils";

function Art({ id }: { id: ResourceId }) {
  if (id === "house-cleaning-price-calculator") {
    const answer = priceFor(EXAMPLE).answer!;
    return <PriceHouse parts={[...workingFor(answer).map((line) => line.cents), answer.profitCents]} className="mx-auto max-w-[13rem] lg:max-w-[17rem]" />;
  }
  if (id === "cleaning-checklists") return <RoomHouse progress={{ kitchen: 1, bath: 1, living: 0.3, bedroom: 0, door: 0 }} className="mx-auto max-w-[23rem]" />;
  if (id === "commercial-cleaning-bid-calculator") {
    const answer = bidFor(BID_EXAMPLE).answer!;
    return <PriceTower parts={[...bidWorking(answer).map((line) => line.cents), answer.profitCents]} className="mx-auto max-w-[13rem]" />;
  }
  if (id === "cleaner-interview-questions") return <Caddy scores={[2, 1, 2, 2, 1, 2, null, null]} className="mx-auto max-w-[23rem]" />;
  if (id === "cleaning-quote-follow-up") return <TwoWeeks days={FOLLOW_UPS.map((step) => step.day)} className="mx-auto max-w-[23rem]" />;
  if (id === "cleaning-service-agreement") return <SignedPaper progress={1} className="mx-auto max-w-[19rem]" />;
  return <CoveredDay className="mx-auto max-w-[23rem]" />;
}

function Card({ resource, wide }: { resource: Resource; wide: boolean }) {
  return (
    <Link href={resourcePath(resource.id)} className="group relative isolate block h-full overflow-hidden rounded-[2rem] focus-visible:outline-3 focus-visible:outline-offset-3 focus-visible:outline-[#6838ef]" style={agentWash(resource.agent)} data-resource-card={resource.id}>
      <div className={cn("grid h-full gap-2", wide ? "lg:grid-cols-[minmax(0,1fr)_minmax(0,38rem)] lg:items-center" : "content-between")}>
        <div className={cn("p-6 pb-0 sm:p-8 sm:pb-0", wide && "lg:p-12")}>
          <p className="text-sm font-semibold" style={{ color: agentSoft(resource.agent) }}>
            {resource.kind}
          </p>
          <h3 className={cn("mt-1 font-heading text-[1.9rem] leading-[1.05] font-semibold tracking-[-0.035em] text-balance", wide ? "sm:text-5xl" : "sm:text-4xl")}>{resource.name}</h3>
          <p className="mt-3 max-w-[44ch] text-[17px] leading-normal font-medium">{resource.gives}</p>
          <span className="mt-5 inline-flex min-h-12 items-center gap-2 rounded-xl bg-[#1a1430] px-5 text-[15px] font-semibold text-white group-hover:bg-[#33294f]">
            Open it
            <ArrowRight className="size-4 motion-safe:transition-transform motion-safe:group-hover:translate-x-1" aria-hidden />
          </span>
        </div>
        <div className={cn("relative flex items-end justify-between", wide && "lg:pt-10")}>
          <div className="min-w-0 flex-1 p-5 sm:p-6">
            <Art id={resource.id} />
          </div>
          <AgentBust agent={resource.agent} className={cn("-ms-14 h-36 sm:h-48", wide && "lg:-ms-8 lg:h-72")} />
        </div>
      </div>
    </Link>
  );
}

/** /resources: every published tool, by the job it helps with. */
export function ResourcesHub() {
  return (
    <div className={cn(marketingPageGutter, "pt-8 pb-20 sm:pt-14 sm:pb-28")} data-resource-hub>
      <div className={marketingShell}>
        <h1 className="max-w-[16ch] font-heading text-[2.6rem] leading-[1.02] font-semibold tracking-[-0.045em] text-balance text-strong sm:text-6xl lg:text-7xl">{RESOURCES_HUB.title}</h1>
        <p className="mt-4 max-w-[46ch] text-lg leading-relaxed text-[#4d4862] sm:text-xl">{RESOURCES_HUB.lead}</p>
        {resourcesByJob().map((job) => (
          <section key={job.id} aria-labelledby={`job-${job.id}`} className="mt-12 sm:mt-16">
            <h2 id={`job-${job.id}`} className="font-heading text-3xl font-semibold tracking-tight text-strong sm:text-4xl">
              {job.title}
            </h2>
            <p className="mt-1.5 text-base text-[#4d4862] sm:text-lg">{job.lead}</p>
            <ul className={cn("mt-6 grid gap-5", job.items.length > 1 && "lg:grid-cols-2")}>
              {job.items.map((resource) => (
                <li key={resource.id}>
                  <Card resource={resource} wide={job.items.length === 1} />
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}
