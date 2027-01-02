/** What Prospector does, as lines of steps: each way from a business it found to a walkthrough. Its Playbook and its setup both show them. */
import type { PlaybookFlow } from "@/components/app/agentic/timeline";

import { hoursWords } from "./compose";
import type { Onboarding } from "./shared";
import type { StrategyDraft } from "./strategy-form";

export const segmentName = (onboarding: Onboarding, draft: StrategyDraft, key: string) => onboarding.segments.find((row) => row.key === key)?.label ?? draft.customSegments.find((row) => `custom:${row.key}` === key)?.label ?? key;
export const names = (list: string[]) => (list.length ? `${list.slice(0, 2).join(", ")}${list.length > 2 ? ` and ${list.length - 2} more` : ""}` : "None chosen");

export function outreachFlows(onboarding: Onboarding, draft: StrategyDraft): PlaybookFlow[] {
  const { limits } = draft;
  const found = { id: "found", kind: "trigger" as const, title: "Found", summary: names(draft.targets.map((key) => segmentName(onboarding, draft, key))) };
  const sales = { id: "sales", kind: "person" as const, title: "Walkthrough", summary: "Sales takes over" };
  return [
    {
      id: "email",
      label: "Email",
      title: "From a stranger to a walkthrough",
      steps: [
        found,
        { id: "first", kind: "message", title: "First email", when: `${limits.dailyNew} a day`, summary: "To an address that was checked", details: <p>Weekdays, {hoursWords(limits.sendStartHour, limits.sendEndHour)} where they are. The Owner approves a campaign&apos;s first email before anything goes.</p> },
        ...(limits.followUps ? [{ id: "follow", kind: "message" as const, title: limits.followUps === 1 ? "Follow-up" : `${limits.followUps} follow-ups`, when: `${limits.followUpDays.join(", then ")} business days`, summary: "Only if nobody has replied", details: <p>Business days, each counted from the email before it. Any reply, from anyone there, stops them. So does a call back or a visit where someone was met.</p> }] : []),
        { id: "yours", kind: "person" as const, title: "Your call", summary: "If they stay quiet", details: <p>A day after an email with no answer, it joins your call list. You call from your own phone.</p> },
        sales,
      ],
    },
    {
      id: "call",
      label: "Call",
      title: "From a number to a walkthrough",
      steps: [
        found,
        { id: "list", kind: "agent", title: "On your list", when: "Up to 12 a day", summary: "With who to ask for and what to say", details: <p>Call backs that are due come first, then anyone who wrote back, then emails with no answer.</p> },
        { id: "ring", kind: "person", title: "You call", summary: "Prospector never dials", details: <p>From your own phone, on a weekday between 8 and 6 where they are.</p> },
        { id: "again", kind: "wait", title: "No answer", when: "After 2 business days", summary: "Three tries, then it stops" },
        sales,
      ],
    },
    {
      id: "visit",
      label: "Visit",
      title: "From a street to a walkthrough",
      steps: [
        found,
        { id: "trip", kind: "agent", title: "Close together", when: "Up to 5 doors", summary: "Picked for you, changed by you" },
        { id: "knock", kind: "person", title: "You knock", summary: "With who to ask for", details: <p>Tick what you see at the door. It goes to Sales with the walkthrough.</p> },
        { id: "rest", kind: "wait", title: "Left alone", when: "For 30 days", summary: "After a visit, whatever came of it" },
        sales,
      ],
    },
  ];
}
