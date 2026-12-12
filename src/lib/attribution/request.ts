/**
 * The visitor facts a request to the public site carries, read on Selestial's web server for the demo confirmation
 * page (src/app/demo/confirmed/actions.ts). Pure, so tests decide exactly as the server does.
 *
 *   Campaign     the selestial_attr cookie (parent domain, so a visit to the access host's ad landing page is seen
 *                on www), plus the campaign parameters the calendar's redirect itself carried, merged by the same
 *                first/latest rules (convex/lib/attribution/model.ts).
 *   Choice       the newer of: this host's own cookie choice (selestial_consent) and the choice the attribution
 *                cookie carried from the landing host. A Global Privacy Control signal (Sec-GPC: 1) means no
 *                advertising, whatever either says.
 *   Meta's ids   _fbp and _fbc only under an advertising "yes".
 *
 * The result has the shape the backend's `journey` argument takes (convex/lib/acquisition/journey.ts), which checks
 * every value again.
 */
import { allowed, choiceFromCookieHeader, isCurrent } from "@/lib/consent/model";

import { attributionFromCookieHeader, merge, touchFromSearch, withoutClickIds, type Touch } from "../../../convex/lib/attribution/model";

export type RequestJourney = { first?: Touch; last?: Touch; consent?: { ads: boolean; at: number }; fbp?: string; fbc?: string; userAgent?: string };

function cookie(header: string, name: string): string | null {
  for (const part of header.split(/;\s*/)) {
    if (part.startsWith(`${name}=`)) {
      try {
        return decodeURIComponent(part.slice(name.length + 1)).slice(0, 500);
      } catch {
        return null;
      }
    }
  }
  return null;
}

export function journeyFromRequest(input: { cookieHeader: string | null; gpc: boolean; userAgent: string | null; search?: string; landing?: string; now: number }): RequestJourney {
  const header = input.cookieHeader ?? "";
  const { now } = input;
  const stored = attributionFromCookieHeader(header, now);
  const local = choiceFromCookieHeader(header);
  // This host's choice, when it still counts, and the one carried from the landing host: the newer one wins.
  const here = isCurrent(local, now) ? { ads: allowed("advertising", local, input.gpc, now), at: local.t } : null;
  const carried = stored?.consent ?? null;
  let consent = here && (!carried || here.at >= carried.at) ? here : carried;
  if (consent && input.gpc) consent = { ads: false, at: consent.at };
  const ads = consent?.ads === true;
  const touch = input.search ? touchFromSearch(input.search, { landing: input.landing ?? "/demo/confirmed", at: now, advertising: ads }) : null;
  let record = stored || touch ? merge(stored, touch, consent ?? undefined) : null;
  if (record && !ads) record = withoutClickIds(record);
  const fbp = ads ? cookie(header, "_fbp") : null;
  const fbc = ads ? cookie(header, "_fbc") : null;
  const userAgent = input.userAgent?.slice(0, 400) || null;
  return {
    ...(record?.first ? { first: record.first } : {}),
    ...(record?.last ? { last: record.last } : {}),
    ...(consent ? { consent } : {}),
    ...(fbp ? { fbp } : {}),
    ...(fbc ? { fbc } : {}),
    ...(userAgent ? { userAgent } : {}),
  };
}
