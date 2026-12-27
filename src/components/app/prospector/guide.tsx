/**
 * "How a campaign works": a made-up campaign to look at, then the steps, each as the product does it today. One page, so
 * there is one place to learn it. Nothing on it sends, charges or turns anything on.
 */
import Link from "next/link";

import { Headline } from "@/components/app/one-answer";
import { Panel } from "@/components/app/shell";
import { ArrowRight } from "@/components/icons";
import { Button } from "@/components/ui/button";

import { ExampleCampaign } from "./example";
import { PROSPECTOR_PATH } from "./shared";

export const GUIDE_STEPS: { title: string; body: string; who: string }[] = [
  { title: "Say who", body: "Start outreach opens the campaign on one page. Press a word in the sentence to change the kinds of business, the place or what you offer.", who: "Owners and managers." },
  { title: "Find them, or bring your list", body: "Find them shows the price per business and asks for a credit ceiling. Nothing is spent above it. Adding your own list costs nothing; checking its addresses uses credits only if you approve that.", who: "Only the Owner approves credits." },
  { title: "Choose who gets it", body: "Only businesses that are ready can be chosen: they fit, they aren't your customers or Sales', and the address was checked. Why this business? shows the reason and the source.", who: "Owners and managers." },
  { title: "Read the email", body: "Read it shows exactly what they get, with the line written for them marked. Edit it, have it written again, tell Prospector something to keep in mind, or leave a business out.", who: "Owners and managers." },
  { title: "Set the pace", body: "How many new businesses a day (15 to start), how many follow-ups and which hours. You can also ask to review every email yourself.", who: "Owners and managers." },
  { title: "Start", body: "The Start button is on the campaign's one page and covers exactly what is shown there. If something is in the way, it is listed beside the button with who fixes it. A wider change later pauses the campaign until it is approved again.", who: "Only the Owner starts it." },
  { title: "Call, or stop by", body: "Accounts lists who is worth a call and which doors are close together, with who to ask for and what to say. You make the call or the visit, then say how it went.", who: "Owners and managers save how it went." },
  { title: "Watch who writes back", body: "The campaign shows who replied and who wants a walkthrough. Every number opens the records behind it. A walkthrough or a price request goes to Sales, and the emails to that business stop.", who: "Anyone can look. Pause is open to owners and managers." },
];

export function ProspectorGuide() {
  return (
    <div className="grid min-w-0 gap-6">
      <Headline className="mb-0" over="Prospector" title="How a campaign works." actions={<Button size="lg" variant="primary" render={<Link href={PROSPECTOR_PATH} />}>Start your own <ArrowRight className="size-4" aria-hidden /></Button>} />
      <ExampleCampaign />
      <Panel title="Step by step">
        <ol className="grid gap-x-8 gap-y-5 @4xl/main:grid-cols-2">
          {GUIDE_STEPS.map((step, i) => (
            <li key={step.title} className="grid grid-cols-[auto_1fr] gap-3">
              <span aria-hidden className="grid size-9 place-items-center rounded-full bg-brand-soft text-base font-semibold text-brand-300">
                {i + 1}
              </span>
              <div className="min-w-0">
                <h3 className="text-base font-semibold text-strong">{step.title}</h3>
                <p className="mt-0.5 text-sm text-foreground">{step.body}</p>
                <p className="mt-0.5 text-sm text-muted-foreground">{step.who}</p>
              </div>
            </li>
          ))}
        </ol>
      </Panel>
      <Panel title="What Prospector never does">
        <ul className="grid list-disc gap-1.5 pl-5 text-sm text-foreground">
          <li>Spend credits you haven&apos;t approved, or above the ceiling you set.</li>
          <li>Email a business you didn&apos;t choose, or one on your do-not-contact list.</li>
          <li>Send an email marked “Read this one” until a person has.</li>
          <li>Add tracking pixels or shortened links, or put personal details in a link.</li>
          <li>Count an email as delivered because the mail provider accepted it.</li>
          <li>Keep finding new businesses unless you turn that on yourself.</li>
          <li>Dial, text or record a call.</li>
        </ul>
      </Panel>
    </div>
  );
}
