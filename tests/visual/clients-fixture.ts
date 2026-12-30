/**
 * The Clients pages, as the test backend answered them (tests/fixtures/clientScreens.json, written by
 * convex/clientScreens.test.ts with CLIENT_SCREENS_OUT). `who` picks whose page is open, `part` which part of it, `?role=office`
 * answers as someone who can't change plans or see money, and `?clients=none` is a company that has none yet.
 */
import records from "../fixtures/clientScreens.json";

type Args = Record<string, string & number & boolean>;
// The records are read by name, in the shapes the pages ask for; the pages' own types are checked where they ask.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const all = records as any;
export const clientIds = all.ids as Record<string, string>;

/** The same question gets the same answer, as a live query does: a page that reads it doesn't draw itself again for nothing. */
const kept = <T>(ask: (args: Args) => T) => {
  const seen = new Map<string, T>();
  return (args: Args) => {
    const key = JSON.stringify(args);
    if (!seen.has(key)) seen.set(key, ask(args));
    return seen.get(key)!;
  };
};
const NONE = { total: 0, rows: [] };
const EMPTY = { all: 0, residential: 0, residential_recurring: 0, residential_one_time: 0, commercial: 0, office: 0, str: 0, prospects: 0, archived: 0 };

export function clientAnswers(role: string, params: URLSearchParams): Record<string, unknown> {
  const none = params.get("clients") === "none";
  const clear = params.get("clients") === "clear";
  const state = params.get("state");
  const overview = role === "office" ? all.officeOverview : all.overview;
  const of = (args: Args) => {
    const one = (role === "office" ? all.office[args.customerId] : null) ?? all.clients[args.customerId] ?? all.clients[clientIds.hannah];
    if (state === "away") return { ...one, profile: { ...one.profile, status: "archived", relationship: "former", archivedAt: all.now - 11 * 86_400_000, archivedReason: "Moved to Denver" }, year: { ...one.year, nextAt: null }, summary: { ...one.summary, nextVisit: null, upcoming: [], attention: [] } };
    if (state === "held") return { ...one, thread: { ...one.thread, held: { by: "Dana Cruz", since: all.now - 5 * 3_600_000, mine: false } } };
    if (state === "late") return { ...one, billing: { ...one.billing, amounts: { ...one.billing.amounts, overdueCents: 16500, dueCents: 0 }, invoices: one.billing.invoices.map((row: { balanceCents: number }) => (row.balanceCents ? { ...row, state: "overdue", stateWords: "Overdue" } : row)) } };
    if (state === "paused") return { ...one, plans: { ...one.plans, plans: one.plans.plans.map((row: object) => ({ ...row, state: "paused", pausedFrom: "2026-12-10", pausedUntil: "2027-01-11" })) } };
    if (state === "asking") return { ...one, summary: { ...one.summary, handling: one.summary.handling.map((row: object, i: number) => (i ? row : { ...row, agentName: "Dispatch", state: "Needs approval", next: "Offer Grace Kim $20 more for Wednesday", blocker: "Waiting for approval: it is money", approvalId: "approval_1" })) } };
    return one;
  };
  const part = (name: string) => kept((args) => of(args)[name]);
  // The test backend has nothing to text or email with. Drawn as a company that has both, unless `?state=unconnected`.
  const connected = (one: { recipients: { sms: { address: string | null }; email: { address: string | null } }[] }) => (state === "unconnected" ? one : { ...one, recipients: one.recipients.map((row) => ({ ...row, sms: row.sms.address ? { ...row.sms, ok: true, words: null, until: null } : row.sms, email: row.email.address ? { ...row.email, ok: true, words: null, until: null } : row.email })) });
  return {
    "clients:overview": none ? { ...overview, counts: EMPTY, attention: overview.attention.map((row: object) => ({ ...row, count: 0 })) } : overview,
    "clients:needYou": kept((args) => (none || clear ? NONE : all.needYou[args.view ?? "all"])),
    "clients:directory": kept((args) => {
      if (none) return [];
      const words = String(args.q ?? "").toLowerCase();
      const rows = all.lists[args.view] as { name: string; owner: { id: string } | null }[];
      const kind = args.attention ? all.needYou.all.rows.map((row: { customerId: string }) => row.customerId) : null;
      return rows.filter((row) => (!words || JSON.stringify(row).toLowerCase().includes(words)) && (!args.ownerId || (args.ownerId === "none" ? !row.owner : row.owner?.id === args.ownerId)) && (!kind || kind.includes((row as unknown as { customerId: string }).customerId)));
    }),
    "clients:duplicates": kept((args) => (String(args.phone ?? "").includes("555") || String(args.name ?? "").toLowerCase().startsWith("hannah") ? [{ customerId: clientIds.hannah, name: "Hannah Morales", reason: "Same phone", status: "active" }] : [])),
    "clients:profile": part("profile"),
    "clients:summary": part("summary"),
    "clients:year": part("year"),
    "clients:archivePreview": { blockers: ["3 visits are booked"], notes: ["Their history and papers are kept."] },
    "clientConversations:latest": part("latest"),
    "clientConversations:thread": part("thread"),
    "clientConversations:composer": kept((args) => connected(of(args).composer)),
    "clientProperties:visits": kept((args) => {
      const one = of(args)[args.when as string];
      return args.propertyId ? { ...one, visits: one.visits.filter((visit: { propertyId: string }) => visit.propertyId === args.propertyId) } : one;
    }),
    "clientProperties:detail": kept((args) => Object.values((role === "office" ? all.office : all.clients) as Record<string, { places: Record<string, unknown> }>).concat(Object.values(all.clients)).map((one) => one.places[args.propertyId]).find(Boolean)),
    "clientProperties:addressImpact": { inArea: true, areaWords: "Inside your service area.", canOverride: true, upcoming: all.clients[clientIds.hannah].upcoming.visits, plans: 1 },
    "servicePlans:forClient": part("plans"),
    "servicePlans:affected": all.affected,
    "servicePlans:changeNotice": (args: Args) => (String(args.kind) === "skip" ? all.notices.skip : all.notices.pause),
    "clientSales:forClient": part("sales"),
    "clientDocuments:documents": part("documents"),
    "clientDocuments:proposals": part("proposals"),
    "clientBilling:summary": part("billing"),
    "clientBilling:credit": part("credit"),
    "clientCare:forRecord": { rows: [], open: 0, paused: false },
    "quality:forCustomer": { open: [], recent: [] },
    "quality:forProperty": { open: [], recent: [], standard: null },
    "agentCollab:forRecord": [],
    "branches:of": null,
    "migration:clientHistory": [],
    "migration:clientBalances": null,
    "migrationImports:forClient": [],
  };
}

/** What each press gets back, where the page needs an answer to go on. Nothing is saved, sent or changed. */
export const clientCalls: Record<string, unknown> = {
  "clients:create": (_answers: unknown, args: { addAnyway?: boolean; name: string }) => (args.name.startsWith("Hannah") && !args.addAnyway ? { created: false, duplicates: [{ customerId: clientIds.hannah, name: "Hannah Morales", reason: "Same name", status: "active" }] } : { created: true, customerId: clientIds.nora }),
  "clientConversations:send": () => ({ status: "queued" }),
  "clientConversations:takeOver": () => ({ stopped: 1 }),
  "servicePlans:skipVisit": () => ({ customerNotice: null }),
  "servicePlans:pause": () => ({ customerNotice: null }),
  "servicePlans:end": () => ({ customerNotice: null }),
  "servicePlans:changeSeries": () => ({ customerNotice: null }),
  "servicePlans:resume": () => ({ customerNotice: null }),
};
