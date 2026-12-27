/** What Prospector's watches answer (convex/prospectorWatches.ts view), made up: every business and address is an example. */
import type { FunctionReturnType } from "convex/server";

import type { api } from "../../convex/_generated/api";

export type SpottedAnswer = Extract<FunctionReturnType<typeof api.prospectorWatches.view>, { started: true }>;

export function spottedAnswer(at: number, running: boolean): SpottedAnswer {
  const HOUR = 60 * 60 * 1000;
  const watch = (kind: SpottedAnswer["watches"][number]["kind"], label: string, blurb: string, on: boolean, more: Partial<SpottedAnswer["watches"][number]> = {}) => ({ kind, label, blurb, every: 7, on, looking: false, lastAt: on ? at - 20 * HOUR : null, nextAt: on ? at + 148 * HOUR : null, why: null, ...more });
  const row = (id: string, more: Partial<SpottedAnswer["spotted"][number]>) => ({ id: id as SpottedAnswer["spotted"][number]["id"], kind: "openings" as const, label: "Just opened", adds: true, name: "", domain: null, fact: "", place: "", openedOn: null, publishedOn: null, deadline: null, sourceUrl: `https://news.example/${id}`, sourceName: "news.example", conflict: null, at: at - 20 * HOUR, ...more });
  return {
    started: true,
    isOwner: true,
    canManage: true,
    ready: { ok: true, credits: 10, place: "Austin, TX" },
    watches: [
      watch("openings", "Just opened", "Businesses near you that opened in the last six weeks.", running),
      watch("bids", "Out for bid", "Public cleaning contracts still taking bids.", running),
      watch("expansions", "Growing", "Local businesses adding a location or moving somewhere bigger.", running, running ? { looking: true } : {}),
      watch("x_requests", "Asking on X", "People near you asking for a cleaner on X. Local posts are few, so expect quiet weeks.", false),
    ],
    spotted: running
      ? [
          row("bid", { kind: "bids", label: "Out for bid", adds: false, name: "Cedar County", fact: "Janitorial services for three county libraries, two evenings a week.", place: "Cedar County, TX", deadline: "2027-03-19", sourceName: "Cedar County Purchasing" }),
          row("gym", { name: "Northside Strength", domain: "northside-strength.example", fact: "Opened a 45,000 square foot gym with group studios and a recovery room.", place: "1200 Example Lane, Austin, TX 78701", openedOn: "2027-02-12", sourceName: "Austin Example News" }),
          row("law", { kind: "expansions", label: "Growing", name: "Rivergate Law", domain: "rivergate-law.example", fact: "Moved its Austin office to 12,700 square feet on the 17th floor downtown.", place: "Downtown Austin, TX", publishedOn: "2027-02-20", sourceName: "Example Business Journal" }),
        ]
      : [],
  };
}
