import Link from "next/link";
import type { ReactNode } from "react";

import { AgentBust, agentSoft, agentWash } from "@/components/app/agent-panel";
import { EarlyAccessLink } from "@/components/marketing/chrome";
import { AgreementTool } from "@/components/resources/agreement-tool";
import { CopyButton } from "@/components/resources/actions";
import { solidTool } from "@/components/resources/styles";
import { BidCalculator } from "@/components/resources/bid-calculator";
import { CallOutTool } from "@/components/resources/call-out-tool";
import { ChecklistTool } from "@/components/resources/checklist-tool";
import { FollowUpTool } from "@/components/resources/follow-up-tool";
import { InterviewTool } from "@/components/resources/interview-tool";
import { PriceCalculator } from "@/components/resources/price-calculator";
import { ProductLinks } from "@/components/resources/product-links";
import { RelatedCard } from "@/components/resources/related-card";
import { AGENT_PAGES, agentPagePath } from "@/lib/marketing/agent-pages";
import { PRIMARY_CTA } from "@/lib/marketing/content";
import { marketingPageGutter, marketingSectionTitle, marketingShell } from "@/lib/marketing/ui";
import { AGREEMENTS, LEGAL_REVIEW } from "@/lib/resources/agreement-text";
import { BID_EXAMPLE, bidFor, bidWorking, SITE_VISIT, siteVisitText } from "@/lib/resources/bid";
import { TIME_LEFT } from "@/lib/resources/call-out";
import { CHECKLISTS, LAST_LOOK } from "@/lib/resources/checklists";
import { checkedWords, resourcePath, RESOURCES, RESOURCES_PATH, type Resource, type ResourceId } from "@/lib/resources/content";
import { LEAVE_OUT } from "@/lib/resources/interview";
import { dollars, plainHours, shortDollars } from "@/lib/resources/numbers";
import { EXAMPLE, priceFor, workingFor } from "@/lib/resources/price";
import { cn } from "@/lib/utils";

const link = "rounded font-semibold text-[#5126c7] underline underline-offset-4 hover:text-[#3b1a99] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef]";
const prose = "max-w-[62ch] text-[17px] leading-relaxed text-[#4d4862]";

function Section({ title, children, className }: { title: string; children: ReactNode; className?: string }) {
  return (
    <section className={cn(marketingPageGutter, "py-10 sm:py-14 print:hidden", className)}>
      <div className={marketingShell}>
        <h2 className={marketingSectionTitle}>{title}</h2>
        {children}
      </div>
    </section>
  );
}

/** The question, and its answer, before anything else. */
function Hero({ resource }: { resource: Resource }) {
  const start = { Calculator: "Put in your numbers", Checklists: "Pick a checklist", Plan: "Open the plan", Questions: "See the questions", Schedule: "Get the texts", Agreement: "Fill it in" }[resource.kind];
  return (
    <div className={cn(marketingPageGutter, "pt-4 pb-6 sm:pt-8 sm:pb-8 print:hidden")}>
      <div className={cn(marketingShell, "relative isolate overflow-hidden rounded-[1.75rem] sm:rounded-[2.25rem]")} style={agentWash(resource.agent)} data-resource-hero>
        <div className="p-5 pb-0 sm:p-10 sm:pb-0 lg:max-w-[64%] lg:p-14">
          <nav aria-label="Breadcrumb" className="text-sm" style={{ color: agentSoft(resource.agent) }}>
            <Link href={RESOURCES_PATH} className="rounded font-semibold underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-current">
              Free resources
            </Link>
            <span aria-hidden> / </span>
            <span aria-current="page">{resource.name}</span>
          </nav>
          <h1 className="mt-3 font-heading text-[2.15rem] leading-[1.04] font-semibold tracking-[-0.04em] text-balance sm:mt-5 sm:text-5xl lg:text-[3.6rem]">{resource.title}</h1>
          <p className="mt-3 text-[17px] leading-normal font-medium text-pretty sm:mt-5 sm:text-xl sm:leading-relaxed" data-answer>
            {resource.answer}
          </p>
        </div>
        <div className="flex items-end justify-between ps-5 sm:ps-10 lg:block lg:p-14 lg:pt-0">
          <a href="#tool" className="mb-5 inline-flex min-h-12 items-center gap-2 rounded-xl bg-[#1a1430] px-5 text-[15px] font-semibold text-white hover:bg-[#33294f] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-current sm:mb-10 lg:mb-0">
            {start}
          </a>
          <AgentBust agent={resource.agent} className="h-28 sm:h-44 lg:absolute lg:right-4 lg:bottom-0 lg:h-[88%] lg:max-h-[25rem] xl:right-10" />
        </div>
      </div>
    </div>
  );
}

function PriceHow() {
  const answer = priceFor(EXAMPLE).answer!;
  const keep = 100 - Number(EXAMPLE.margin);
  return (
    <Section title="How the price is worked out">
      <p className={cn(prose, "mt-4")}>
        Cost first, then profit. Every line below uses example numbers: {EXAMPLE.people} people for {EXAMPLE.hours} hours at ${EXAMPLE.pay} an hour, with {EXAMPLE.payroll}% payroll costs on top. They aren’t averages, and they aren’t advice on what to pay.
      </p>
      <div className="mt-6 overflow-x-auto rounded-3xl bg-[#f4f0ff] p-2 sm:p-4" tabIndex={0} role="region" aria-label="Worked example">
        <table className="w-full border-separate border-spacing-y-1 text-left text-[15px]">
          <caption className="sr-only">A worked example with example numbers</caption>
          <thead>
            <tr className="text-sm text-muted-foreground">
              <th scope="col" className="px-3 py-2 font-semibold">Step</th>
              <th scope="col" className="px-3 py-2 font-semibold">How</th>
              <th scope="col" className="px-3 py-2 text-right font-semibold">Example</th>
            </tr>
          </thead>
          <tbody className="text-strong">
            {[
              ...workingFor(answer).map((line) => ({ step: line.label, how: line.how, value: dollars(line.cents) })),
              { step: "What it costs you", how: "Add those four lines", value: dollars(answer.result.totalCostCents) },
              { step: "Price that keeps your profit", how: `${dollars(answer.result.totalCostCents)} ÷ ${(keep / 100).toFixed(2)}, because ${EXAMPLE.margin}% profit leaves ${keep}% for costs`, value: dollars(Math.round((answer.result.totalCostCents * 100) / keep)) },
              { step: "What you charge", how: "Rounded up to the next $5", value: shortDollars(answer.priceCents) },
            ].map((row, index, rows) => (
              <tr key={row.step} className={index === rows.length - 1 ? "[&>*]:bg-[#1a1430] [&>*]:text-white" : "[&>*]:bg-white"}>
                <th scope="row" className="rounded-s-xl px-3 py-3 align-top font-semibold">{row.step}</th>
                <td className="px-3 py-3 align-top leading-snug">{row.how}</td>
                <td className="rounded-e-xl px-3 py-3 text-right align-top font-semibold tabular-nums">{row.value}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <h3 className="mt-10 font-heading text-2xl font-semibold tracking-tight text-strong">Margin and markup aren’t the same</h3>
      <p className={cn(prose, "mt-2")}>
        Margin is your profit as a share of the price. Markup is your profit as a share of the cost. In the example you keep {dollars(answer.profitCents)}. That’s a {answer.marginPercent}% margin and a {answer.markupPercent}% markup. This page asks for margin, because that’s the part of each check you get to keep.
      </p>
    </Section>
  );
}

function ChecklistHow() {
  const rows = [
    { word: "Top to bottom", body: "Fans, shelves, counters, then floors. Dust falls on what you haven’t done yet." },
    { word: "Dry before wet", body: "Dust and vacuum before you spray. Wet dust turns into streaks." },
    { word: "Spray, then leave", body: "Spray the shower and toilet first and clean something else while it works. Never mix two products." },
    { word: "Back to the door", body: "Mop your way out. Tick the room as you leave it." },
  ];
  return (
    <Section title="How to work through it">
      <ul className="mt-6 grid gap-3 sm:grid-cols-2">
        {rows.map((row) => (
          <li key={row.word} className="rounded-3xl bg-[#e3f4ff] p-5 text-[#06263f] sm:p-6">
            <h3 className="font-heading text-2xl font-semibold tracking-tight">{row.word}</h3>
            <p className="mt-1.5 text-base leading-relaxed">{row.body}</p>
          </li>
        ))}
      </ul>
      <p className={cn(prose, "mt-6")}>
        For example: a new cleaner’s “done” is a wiped sink. Yours is a dry one with no water spots. Walk the first home together with the list, and agree on the finish line in each room.
      </p>
    </Section>
  );
}

function CallOutHow() {
  return (
    <Section title="How long do you have?">
      <div className="mt-6 overflow-x-auto rounded-3xl bg-[#ffefc4] p-2 sm:p-4" tabIndex={0} role="region" aria-label="What to do by how long you have">
        <table className="w-full border-separate border-spacing-y-1 text-left text-[15px] text-[#2b1900]">
          <caption className="sr-only">What to do first, and when to tell the customer, by how long is left before the job</caption>
          <thead>
            <tr className="text-sm">
              <th scope="col" className="px-3 py-2 font-semibold">You found out</th>
              <th scope="col" className="px-3 py-2 font-semibold">Do this first</th>
              <th scope="col" className="px-3 py-2 font-semibold">Tell the customer</th>
            </tr>
          </thead>
          <tbody>
            {TIME_LEFT.map((row) => (
              <tr key={row.left} className="[&>*]:bg-white">
                <th scope="row" className="rounded-s-xl px-3 py-3 align-top font-semibold">{row.left}</th>
                <td className="px-3 py-3 align-top leading-snug">{row.first}</td>
                <td className="rounded-e-xl px-3 py-3 align-top leading-snug">{row.customer}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className={cn(prose, "mt-6")}>
        For example: it’s 8:15 and Sam texts that they can’t make a 10am clean. You ask Jo at 8:20 with ten minutes to answer, then Max at 8:30. By 9:00 the customer either knows who’s coming or has two new times to choose from.
      </p>
    </Section>
  );
}


function BidHow() {
  const answer = bidFor(BID_EXAMPLE).answer!;
  const keep = 100 - Number(BID_EXAMPLE.margin);
  return (
    <>
      <Section title="Walk the site first">
        <p className={cn(prose, "mt-4")}>The price is only as good as the hours you put in. Take this list with you.</p>
        <ul className="mt-6 grid gap-4 lg:grid-cols-3">
          {SITE_VISIT.map((group) => (
            <li key={group.title} className="rounded-3xl bg-[#e9e1ff] p-6 text-[#23104f]">
              <h3 className="font-heading text-2xl font-semibold tracking-tight">{group.title}</h3>
              <ul className="mt-3 grid list-disc gap-2 ps-5 text-base leading-snug marker:text-[#6f45e6]">
                {group.items.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
        <CopyButton resource="commercial-cleaning-bid-calculator" text={siteVisitText()} label="Copy the site list" className={cn(solidTool, "mt-5")} />
      </Section>
      <Section title="How the bid is worked out">
        <p className={cn(prose, "mt-4")}>
          One month at a time. Every line uses example numbers: {BID_EXAMPLE.people} people for {BID_EXAMPLE.hours} hours, {BID_EXAMPLE.visits} visits a week. They aren’t averages, and they aren’t advice on what to pay.
        </p>
        <div className="mt-6 overflow-x-auto rounded-3xl bg-[#f4f0ff] p-2 sm:p-4" tabIndex={0} role="region" aria-label="Worked example">
          <table className="w-full border-separate border-spacing-y-1 text-left text-[15px]">
            <caption className="sr-only">A worked example with example numbers</caption>
            <thead>
              <tr className="text-sm text-muted-foreground">
                <th scope="col" className="px-3 py-2 font-semibold">Step</th>
                <th scope="col" className="px-3 py-2 font-semibold">How</th>
                <th scope="col" className="px-3 py-2 text-right font-semibold">Example</th>
              </tr>
            </thead>
            <tbody className="text-strong">
              {[
                { step: "Visits in a month", how: `${BID_EXAMPLE.visits} a week × 52 weeks ÷ 12 months`, value: plainHours(answer.visits) },
                ...bidWorking(answer).map((line) => ({ step: line.label, how: line.how, value: dollars(line.cents) })),
                { step: "What it costs you", how: "Add those four costs", value: dollars(answer.totalCostCents) },
                { step: "Price that keeps your profit", how: `${dollars(answer.totalCostCents)} ÷ ${(keep / 100).toFixed(2)}, because ${BID_EXAMPLE.margin}% profit leaves ${keep}% for costs`, value: dollars(Math.round((answer.totalCostCents * 100) / keep)) },
                { step: "What you bid each month", how: "Rounded up to the next $5", value: shortDollars(answer.priceCents) },
              ].map((row, index, rows) => (
                <tr key={row.step} className={index === rows.length - 1 ? "[&>*]:bg-[#1a1430] [&>*]:text-white" : "[&>*]:bg-white"}>
                  <th scope="row" className="rounded-s-xl px-3 py-3 align-top font-semibold">{row.step}</th>
                  <td className="px-3 py-3 align-top leading-snug">{row.how}</td>
                  <td className="rounded-e-xl px-3 py-3 text-right align-top font-semibold tabular-nums">{row.value}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>
    </>
  );
}

function InterviewHow() {
  return (
    <Section title="Questions to leave out">
      <p className={cn(prose, "mt-4")}>
        These aren’t about the job, and the answers can be used to show you weren’t hiring fairly. Ask about the work instead, and ask everyone.
      </p>
      <ul className="mt-6 grid gap-3">
        {LEAVE_OUT.map((row) => (
          <li key={row.about} className="grid gap-3 rounded-3xl bg-[#e0f8ea] p-5 text-[#063527] sm:grid-cols-[11rem_minmax(0,1fr)_minmax(0,1fr)] sm:gap-6 sm:p-6">
            <h3 className="font-heading text-lg leading-snug font-semibold tracking-tight">{row.about}</h3>
            <p className="text-base leading-snug">
              <strong className="block text-sm font-semibold text-[#a3242b]">Don’t ask</strong>“{row.not}”
            </p>
            <p className="text-base leading-snug">
              <strong className="block text-sm font-semibold text-[#0b5e41]">Ask this</strong>“{row.instead}”
            </p>
          </li>
        ))}
      </ul>
      <p className={cn(prose, "mt-6")}>For example: someone tells you they missed a shift because a child was sick. Don’t ask about the child. Ask, “How did you let people know?” and score that.</p>
    </Section>
  );
}

function FollowUpHow() {
  const rows = [
    { word: "One question", body: "Every text ends with something easy to answer." },
    { word: "Their words", body: "Name the clean you quoted, so they don’t have to look it up." },
    { word: "Real times", body: "Only offer days you could send someone." },
    { word: "A way out", body: "The last text lets them say no without a reason." },
  ];
  return (
    <Section title="What every text does">
      <ul className="mt-6 grid gap-3 sm:grid-cols-2">
        {rows.map((row) => (
          <li key={row.word} className="rounded-3xl bg-[#e9e1ff] p-5 text-[#23104f] sm:p-6">
            <h3 className="font-heading text-2xl font-semibold tracking-tight">{row.word}</h3>
            <p className="mt-1.5 text-base leading-relaxed">{row.body}</p>
          </li>
        ))}
      </ul>
      <p className={cn(prose, "mt-6")}>For example: you send a quote on Monday with “mornings or afternoons?” Nothing comes back. On Wednesday you check it arrived. On Saturday you offer Tuesday at 9 or Thursday at 1, and they pick Thursday. You’re done, and the last text never goes out.</p>
    </Section>
  );
}

const UNREVIEWED = "Draft. No lawyer has reviewed this wording yet. Don’t use it with a customer.";

function AgreementHow() {
  const rows = [
    { word: "Fill it in together", body: "Read it out loud with the customer once. Anything they frown at, change." },
    { word: "Have it checked", body: "Once a lawyer near you has read it, you can use it again and again." },
    { word: "Both keep a copy", body: "Send it the same day. A copy nobody can find is no help." },
    { word: "Look at it every year", body: "New price, new hours, new rooms: sign a fresh one." },
  ];
  return (
    <Section title="From blank to signed">
      <ul className="mt-6 grid gap-3 sm:grid-cols-2">
        {rows.map((row) => (
          <li key={row.word} className="rounded-3xl bg-[#ffe6f4] p-5 text-[#370f35] sm:p-6">
            <h3 className="font-heading text-2xl font-semibold tracking-tight">{row.word}</h3>
            <p className="mt-1.5 text-base leading-relaxed">{row.body}</p>
          </li>
        ))}
      </ul>
      <p className={cn(prose, "mt-6")}>For example: you agree on every other Tuesday, kitchen, two bathrooms and floors, with the oven left out. In March they ask why the oven’s never done. You both open the agreement, and it takes a minute instead of a customer.</p>
    </Section>
  );
}

const HOW: Record<ResourceId, () => ReactNode> = { "house-cleaning-price-calculator": PriceHow, "cleaning-checklists": ChecklistHow, "cleaner-call-out-plan": CallOutHow, "commercial-cleaning-bid-calculator": BidHow, "cleaner-interview-questions": InterviewHow, "cleaning-quote-follow-up": FollowUpHow, "cleaning-service-agreement": AgreementHow };

function Tool({ id }: { id: ResourceId }) {
  if (id === "house-cleaning-price-calculator") return <PriceCalculator />;
  if (id === "cleaning-checklists") return <ChecklistTool lists={CHECKLISTS} lastLook={LAST_LOOK} />;
  if (id === "commercial-cleaning-bid-calculator") return <BidCalculator />;
  if (id === "cleaner-interview-questions") return <InterviewTool />;
  if (id === "cleaning-quote-follow-up") return <FollowUpTool />;
  if (id === "cleaning-service-agreement") return <AgreementTool texts={AGREEMENTS} draft={LEGAL_REVIEW ? null : UNREVIEWED} />;
  return <CallOutTool />;
}

const TOOL_TITLE: Record<ResourceId, string | null> = { "house-cleaning-price-calculator": "Work out your price", "cleaning-checklists": null, "cleaner-call-out-plan": "The plan, step by step", "commercial-cleaning-bid-calculator": "Work out your monthly price", "cleaner-interview-questions": "Eight questions to ask everyone", "cleaning-quote-follow-up": "Four texts, twelve days", "cleaning-service-agreement": null };

export function ResourcePageView({ resource }: { resource: Resource }) {
  const agent = AGENT_PAGES[resource.agent];
  const How = HOW[resource.id];
  const title = TOOL_TITLE[resource.id];
  return (
    <article data-resource-page={resource.id}>
      <Hero resource={resource} />
      <section id="tool" aria-label={resource.name} className={cn(marketingPageGutter, "scroll-mt-20 pb-10 sm:pb-14 print:p-0")}>
        <div className={marketingShell}>
          {title ? <h2 className={cn(marketingSectionTitle, "mt-4 mb-6 print:mt-0 print:mb-3 print:text-xl")}>{title}</h2> : null}
          <Tool id={resource.id} />
          <p className="mt-6 hidden text-[10px] print:block">Free from Selestial. www.selestial.io{resourcePath(resource.id)}</p>
        </div>
      </section>

      <How />

      <Section title="Mistakes that cost you">
        <ul className="mt-6 grid gap-x-10 gap-y-7 sm:grid-cols-2">
          {resource.mistakes.map((mistake) => (
            <li key={mistake.title}>
              <h3 className="font-heading text-xl font-semibold tracking-tight text-strong">{mistake.title}</h3>
              <p className="mt-1.5 text-base leading-relaxed text-[#4d4862]">{mistake.body}</p>
            </li>
          ))}
        </ul>
      </Section>

      <Section title="Questions owners ask">
        <div className="mt-6 grid gap-3">
          {resource.questions.map((item) => (
            <div key={item.q} className="rounded-3xl bg-[#f1ecfd] p-5 sm:p-7">
              <h3 className="font-heading text-xl font-semibold tracking-tight text-strong">{item.q}</h3>
              <p className={cn(prose, "mt-2")}>{item.a}</p>
            </div>
          ))}
        </div>
      </Section>

      <Section title="More free tools">
        <ul className="mt-6 grid gap-4 sm:grid-cols-2">
          {resource.related.map((id) => (
            <li key={id} className="grid">
              <RelatedCard resource={RESOURCES[id]} />
            </li>
          ))}
        </ul>
      </Section>

      <section className={cn(marketingPageGutter, "py-10 sm:py-14 print:hidden")}>
        <ProductLinks resource={resource.id} className={cn(marketingShell, "grid gap-6 rounded-3xl bg-white p-6 ring-1 ring-[#1a1430]/10 sm:p-9 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center")}>
          <div>
            <h2 className="font-heading text-2xl font-semibold tracking-tight text-strong sm:text-[1.75rem]">{resource.selestial.title}</h2>
            <p className={cn(prose, "mt-2")}>
              {resource.selestial.body} You choose what it does on its own and what waits for your yes.{" "}
              <Link href={agentPagePath(agent.id)} className={link}>
                See what {agent.name} does
              </Link>
            </p>
          </div>
          <EarlyAccessLink position={`resource-${resource.id}`}>{PRIMARY_CTA.label}</EarlyAccessLink>
        </ProductLinks>
      </section>

      <Section title="Sources" className="pb-20 sm:pb-24">
        <ul className="mt-5 grid gap-4">
          {resource.sources.map((source) => (
            <li key={source.url} className="max-w-[72ch] text-[15px] leading-relaxed text-[#4d4862]">
              <a href={source.url} rel="noopener" className={link}>
                {source.label}
              </a>
              , {source.publisher}. {source.says} Read {checkedWords(source.checkedOn)}.
            </li>
          ))}
        </ul>
        <p className="mt-6 text-[15px] text-[#4d4862]">
          Published by Selestial. Last checked <time dateTime={resource.checkedOn}>{checkedWords(resource.checkedOn)}</time>. General help for cleaning companies, not legal, tax or safety advice for your business.
        </p>
      </Section>
    </article>
  );
}
