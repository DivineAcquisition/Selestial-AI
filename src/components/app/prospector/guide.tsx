/**
 * "Send your first campaign": the in-app guide. Plain steps, each pointing at the screen that does it. It describes
 * what the product does today and nothing it doesn't: no step here sends, charges or turns anything on.
 */
import Link from "next/link";

import { PageHeader, Panel } from "@/components/app/shell";
import { ArrowRight } from "@/components/icons";
import { Button } from "@/components/ui/button";

import { PROSPECTOR_LEAD, PROSPECTOR_PATH } from "./shared";

export const GUIDE_STEPS: { title: string; body: string; who: string }[] = [
  {
    title: "Check what's ready",
    body: "Open Prospector. The \"What works right now\" panel shows search, contact checks, drafting, sending, replies and the place your link sends people. Anything Unknown or Needs setup names who fixes it and links straight there, and brings you back when you're done.",
    who: "Anyone on the team can look. Fixes go to the person named.",
  },
  {
    title: "Say who you want to reach",
    body: "Start outreach, then pick the kinds of businesses, the area and the role to write to. Nothing is searched yet. Save draft keeps your place.",
    who: "Owners and managers.",
  },
  {
    title: "Find businesses or import your own list",
    body: "Find businesses uses Selestial credits, so it shows the price per business and asks for a credit ceiling you approve. Nothing is spent above that ceiling. Importing your own list costs nothing to add; checking contacts on it uses credits only if you approve that.",
    who: "Only an Owner can approve credits.",
  },
  {
    title: "Choose which businesses to email",
    body: "Each business sits in a group: Ready, Needs a contact, Needs research, Already a customer, Contacted recently, Do not contact. Only Ready businesses can be chosen. Open Why on any row to see the reason and the source.",
    who: "Owners and managers.",
  },
  {
    title: "Pick the ask",
    body: "Choose a walkthrough or a quote request. Open as recipient shows exactly the page the business will see. Walkthrough times come from your walkthrough hours; with no open times, people can ask for one instead.",
    who: "Owners and managers. Walkthrough hours are set under Sales.",
  },
  {
    title: "Review the emails",
    body: "Prepare emails writes the first few drafts. Edit, regenerate or exclude any of them. Emails stay between 60 and 100 words, in plain text, with your address and an unsubscribe line. A draft with weak or unsupported details is marked Needs review and never goes out on its own.",
    who: "Owners and managers.",
  },
  {
    title: "Set the pace and approve",
    body: "Pick how many new businesses a day (15 to start), follow-ups on business days 3 and 7, and whether you review every email or approve the first one and let the rest go out within your limits. Approve & start outreach records exactly what you approved; changing the list, the ask or the email later pauses the campaign until you approve again.",
    who: "Only an Owner can approve and start.",
  },
  {
    title: "Watch it work",
    body: "The campaign page shows status, the sending mailbox, today's allowance and the next send from the real queue. Pause stops new emails at once. Every number opens the records behind it. Replies and walkthrough requests go to Sales and stop that business's outreach.",
    who: "Anyone can look. Pause is open to owners and managers.",
  },
];

export function ProspectorGuide() {
  return (
    <>
      <PageHeader title="Send your first campaign" lead={PROSPECTOR_LEAD} crumbs={[{ label: "Prospector", href: PROSPECTOR_PATH }, { label: "Guide" }]} />
      <div className="grid gap-5">
        <Panel title="Eight steps, about twenty minutes">
          <ol className="grid gap-4">
            {GUIDE_STEPS.map((step, i) => (
              <li key={step.title} className="grid grid-cols-[auto_1fr] gap-3">
                <span aria-hidden className="mt-0.5 flex size-7 items-center justify-center rounded-full border border-border bg-background text-xs font-semibold text-strong">
                  {i + 1}
                </span>
                <div className="min-w-0">
                  <h3 className="font-medium text-strong">{step.title}</h3>
                  <p className="mt-1 text-sm text-foreground">{step.body}</p>
                  <p className="mt-1 text-xs text-muted-foreground">{step.who}</p>
                </div>
              </li>
            ))}
          </ol>
        </Panel>
        <Panel title="What Prospector never does">
          <ul className="grid list-disc gap-1.5 pl-5 text-sm text-foreground">
            <li>Spend credits you haven&apos;t approved, or above the ceiling you set.</li>
            <li>Email a business you didn&apos;t choose, or one on your do-not-contact list.</li>
            <li>Send an email marked Needs review.</li>
            <li>Add tracking pixels or shortened links, or put personal details in a link.</li>
            <li>Count an email as delivered because the mail provider accepted it.</li>
            <li>Keep finding new businesses unless you turn that on yourself.</li>
          </ul>
        </Panel>
        <div className="flex flex-wrap gap-2">
          <Button render={<Link href={PROSPECTOR_PATH} />}>
            Start outreach <ArrowRight className="size-4" aria-hidden />
          </Button>
          <Button variant="ghost" render={<Link href={`${PROSPECTOR_PATH}/example`} />}>
            See an example
          </Button>
        </div>
      </div>
    </>
  );
}
