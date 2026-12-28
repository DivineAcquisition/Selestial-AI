/** What the page a person came from is about, so a new chat suggests questions from that part of the business first. */
import type { Topic } from "../../../../convex/lib/chat/openers";

/** Most specific first: the first prefix that matches wins. */
const TOPIC_OF: readonly [string, Topic][] = [
  ["/app/agents/sales", "sales"],
  ["/app/agents/prospector", "prospector"],
  ["/app/agents/marketing", "marketing"],
  ["/app/agents/retention", "retention"],
  ["/app/agents/dispatch", "dispatch"],
  ["/app/agents/quality", "quality"],
  ["/app/agents/customer-care", "customer-care"],
  ["/app/agents/recruiter", "recruiter"],
  ["/app/services", "services"],
  ["/app/calendar", "dispatch"],
  ["/app/inbox", "customer-care"],
  ["/app/finance", "finance"],
  ["/app/approvals", "approvals"],
];

export function topicFor(path: string | null | undefined): Topic | undefined {
  const bare = path?.split("?")[0];
  return bare ? TOPIC_OF.find(([prefix]) => bare === prefix || bare.startsWith(`${prefix}/`))?.[1] : undefined;
}
