/**
 * The Buildings pages, as the test backend answered them (tests/fixtures/buildingScreens.json, written by
 * convex/buildingScreens.test.ts with BUILDING_SCREENS_OUT). `?at=` picks the moment: a yes is needed (the default), several are,
 * the answer is awaited, all is covered, nobody can take it, tonight is under way, or it is finished. `at=none` is a company with
 * no buildings and `at=locked` one whose plan leaves them out. `?role=office` answers as someone who can't say yes.
 */
import records from "../fixtures/buildingScreens.json";

type Args = Record<string, string>;
// The records are read by name, in the shapes the pages ask for; the pages' own types are checked where they ask.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const all = records as any;
export const buildingIds = { customerId: all.customerId as string, propertyId: all.propertyId as string, places: all.places as Record<string, string>, jobId: all.jobId as string, setupId: all.setupId as string };

/** The same question gets the same answer, as a live query does. */
const kept = <T>(ask: (args: Args) => T) => {
  const seen = new Map<string, T>();
  return (args: Args) => {
    const key = JSON.stringify(args);
    if (!seen.has(key)) seen.set(key, ask(args));
    return seen.get(key)!;
  };
};
/** The recorded contract near its end, with three more beside it. Made up here: one that renews, one decided, one that is far off. */
function contracts(answer: { rows: { client: string; renewal: object }[] }) {
  const [first] = answer.rows;
  const more = (id: string, client: string, site: string, cents: number, endsOn: string, daysLeft: number, extra: object = {}) => ({ ...first, id, setupId: id, client, sites: [site], fee: { cents, timing: "start" }, renewal: { ...first!.renewal, endsOn, daysLeft, ...extra } });
  return { ...answer, rows: [{ ...first, renewal: { ...first!.renewal, endsOn: "2027-03-01", daysLeft: 77 } }, more("c2", "Harbor Health", "Harbor Clinic", 340_000, "2027-06-01", 169, { renewsItself: true }), more("c3", "First Mutual Bank", "First Mutual", 115_000, "2027-09-30", 290, { decision: { kind: "renew", words: "Renewing it", by: "Rae Owner", note: null } }), more("c4", "Lakeside Schools", "Lakeside School Office", 98_000, "2027-10-15", 305)] };
}
const LOCKED = { allowed: false, why: "Building crews and shift coverage isn’t part of the Launch plan." };

export function buildingAnswers(role: string, params: URLSearchParams): Record<string, unknown> {
  const at = params.get("at") ?? (role === "office" ? "office" : "yes");
  const now = all.at[at] ?? all.at.yes;
  const shared = role === "office" ? all.sharedOffice : all.shared;
  const locked = at === "locked";
  const month = kept((args) => {
    // Three visits a week, from the contract's own tasks: what the server works out for the month.
    const tasks = shared["commercialContracts:forSetup"].sites[0].tasks as { id: string; task: string }[];
    const days = [];
    for (let day = 1; day <= new Date(Date.UTC(Number(args.month.slice(0, 4)), Number(args.month.slice(5)), 0)).getUTCDate(); day += 1) {
      const date = `${args.month}-${String(day).padStart(2, "0")}`;
      const weekday = new Date(`${date}T12:00:00Z`).getUTCDay();
      if (![1, 3, 5].includes(weekday) || date === "2026-12-25" || date < "2026-12-01") continue;
      const on = tasks.filter((task) => ["trash", "restrooms"].includes(task.id) || (task.id === "dust" && weekday !== 3) || (task.id === "glass" && weekday === 3) || (task.id === "floors" && weekday === 5 && day <= 7) || (task.id === "carpet" && weekday === 5 && day <= 7 && ["01", "04", "07", "10"].includes(args.month.slice(5))));
      const past = date < "2026-12-14";
      days.push({ date, jobId: past || date < "2027-01-16" ? `visit_${date}` : null, planned: date >= "2027-01-16", exception: null, minutes: on.some((task) => task.id === "carpet") ? 210 : on.some((task) => task.id === "floors") ? 150 : 120, tasks: on.map((task) => ({ id: task.id, label: task.task, state: past ? "done" : "open" })) });
    }
    return { days, made: true };
  });
  const photo = (id: string, item: string, kind: string) => ({ evidenceId: id, kind, url: "data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 viewBox=%270 0 40 30%27%3E%3Crect width=%2740%27 height=%2730%27 fill=%27%23e6dffa%27/%3E%3Cpath d=%27M6 24V8h12v16M24 24V13h10v11%27 stroke=%27%238f66fb%27 stroke-width=%272%27 fill=%27none%27/%3E%3C/svg%3E", held: null, expiring: true, by: "Lena Voss", uploadedAt: now.now, item });
  const change = params.get("change") === "1" ? [{ version: 2, by: "Dana Cruz", state: "proposed", effectiveFrom: "2027-01-08", siteKey: "hq", reason: "Glass on Fridays too", clientAgreed: null, upcoming: false }] : [];
  return {
    "commercialFacilities:board": at === "none" ? { allowed: true, rows: [], more: 0, companyTimezone: "America/Chicago", days: now.board.days, canManage: true } : locked ? LOCKED : now.board,
    "commercialFacilities:view": locked ? LOCKED : kept((args) => now.views[args.propertyId] ?? now.views[all.propertyId]),
    "commercialFacilities:work": kept((args) => now.work[args.jobId]),
    "commercialFacilities:replacements": kept((args) => now.replacements[args.jobId] ?? null),
    "commercialFacilities:happened": kept((args) => now.happened[args.propertyId] ?? now.happened[all.propertyId]),
    // `due=1`: Quality's standard asks someone to check Friday's visit, and an earlier one had an issue.
    "commercialInspections:forProperty": kept((args) => {
      const found = now.inspections[args.propertyId] ?? now.inspections[all.propertyId];
      if (params.get("due") !== "1" || args.propertyId !== all.propertyId || !found?.allowed) return found;
      const before = { jobId: "visit_earlier", startsAt: now.now - 7 * 86_400_000, status: "completed", due: false, inspection: { status: "complete", revision: 2, issues: [{ label: "Clean restrooms", note: "Mirror streaked" }], corrective: { owner: "Dana Cruz", dueAt: now.now - 4 * 86_400_000, caseId: "case_1", open: false } } };
      return { ...found, visits: [...found.visits.map((visit: { inspection: unknown }) => (visit.inspection ? visit : { ...visit, due: true })), before] };
    }),
    ...shared,
    ...(params.get("rows") === "1" ? { "commercialBilling:contracts": contracts(shared["commercialBilling:contracts"]) } : {}),
    "commercialInspections:forJob": shared["commercialInspections:forJob"] ? { ...shared["commercialInspections:forJob"], items: shared["commercialInspections:forJob"].items.map((item: { label: string }) => (item.label === "Clean restrooms" ? { ...item, photos: 2 } : item)) } : null,
    "commercialContracts:forSetup": { ...shared["commercialContracts:forSetup"], changes: change },
    "commercialContracts:month": month,
    "commercialContracts:previewAmendment": { added: [{ task: "Clean glass", when: "Wednesday and Friday" }], removed: [], changed: [], visits: 4, keeps: "Visits before then keep today’s tasks." },
    "dispatchViews:jobPhotos": [photo("p1", "Clean restrooms", "before"), photo("p2", "Clean restrooms", "after")],
    "clientCare:forRecord": { rows: [], open: 0, paused: false },
    "quality:forProperty": { open: [], recent: [], standard: null },
    "companyAgreements:forRecord": [],
    "branches:of": null,
    "branches:list": { company: { name: "Harbor Clean Co.", timezone: "America/Chicago", supplies: false }, branches: [], sites: [], limited: false },
    "commercialSupplies:overview": { allowed: false },
  };
}

/** What each press gets back. A yes to Dispatch's pick turns the page to the moment after it, as the live query would. */
export const buildingCalls: Record<string, unknown> = {
  "approvals:decide": (answers: Record<string, unknown>) => {
    if (new URLSearchParams(window.location.search).get("refuse") === "1") return { carriedOut: { ok: false, detail: "Mia Kerr is no longer free then. Dispatch is looking for the next one." } };
    Object.assign(answers, buildingAnswers("owner", new URLSearchParams("at=waiting")));
    return { carriedOut: { ok: true, detail: "Asked Mia." } };
  },
  "commercialFacilities:ask": () => ({ respondBy: 0, needsManager: new URLSearchParams(window.location.search).get("exception") === "1" ? "This takes them past 40 hours this week. An Owner or Manager decides on this one, and they have been told." : null }),
  "commercialInspections:save": () => ({ revision: 1, caseId: null }),
  "commercialContracts:decideOwed": () => ({ longer: null }),
};
