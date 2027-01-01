/**
 * Pages whose address was changed to match what they are called (docs/glossary.md, January 1, 2027). Links to the old
 * addresses are in emails, notifications and bookmarks, so each keeps working: the proxy (src/proxy.ts) sends the person on
 * before a page is opened, with everything the link named. Pure.
 */
import { forwardTo } from "./forward-to";

export const MOVED_PAGES = {
  "/app/settings/integrations": "/app/settings/connected-apps",
  "/app/agents/recruiter/hiring-setup": "/app/agents/recruiter/playbook",
  "/app/agents/customer-care/care-setup": "/app/agents/customer-care/playbook",
  "/app/agents/marketing/setup": "/app/agents/marketing/playbook",
  "/app/agents/prospector/strategy": "/app/agents/prospector/playbook",
  "/app/agents/sales/calls-messages": "/app/agents/sales/conversations",
} as const;

type Query = Record<string, string | string[] | undefined>;

/** Where a page that moved is now, pages beneath it included, or null for an address that didn't move. */
export function movedPage(pathname: string, query: Query): string | null {
  const path = pathname.replace(/\/+$/, "");
  for (const [from, to] of Object.entries(MOVED_PAGES)) {
    if (path === from || path.startsWith(`${from}/`)) return forwardTo(`${to}${path.slice(from.length)}`, query);
  }
  return null;
}
