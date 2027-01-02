/**
 * Live Jobs, without React: the filters, the order, the board's columns, how a marker looks, clustering and
 * same-property stacking, and the box that fits the visits. The map, the board and the list all read the
 * same visits through these, so a visit never means one thing on the map and another in the list.
 *
 * The states themselves are worked out on the server (convex/lib/field/states.ts); this only shows them.
 */

export type ViewMode = "map" | "board" | "list";
export const VIEWS: { id: ViewMode; label: string }[] = [
  { id: "map", label: "Map" },
  { id: "board", label: "Board" },
  { id: "list", label: "List" },
];

export type Execution = "scheduled" | "in_progress" | "submitted" | "completed" | "canceled";
export type Quality = "not_submitted" | "pending" | "reviewing" | "needs_evidence" | "concern" | "human_decision" | "complete" | "blocked" | "failed";
export type Stage = "unconfirmed" | "confirmed" | "in_progress" | "submitted" | "completed";
export type Owner = "dispatch" | "quality" | "customer-care" | "sales" | "retention" | "cleaner" | "you";

/** The parts of a Live Jobs visit this module reads (convex/fieldOps.ts day). */
export type VisitLike = {
  jobId: string;
  startsAt: number;
  serviceType: string;
  cancelled: boolean;
  customer?: string | null;
  crew: { cleanerId: string }[];
  field: {
    propertyId: string;
    point: { lat: number; lng: number } | null;
    area: { id: string; label: string };
    stage: Stage | null;
    attention: { code: string; words: string }[];
    dims: { execution: Execution; quality: { state: Quality } };
  };
};

// ── Words ───────────────────────────────────────────────────────────────────────────────────────────

export const OWNER_WORDS: Record<Owner, string> = {
  dispatch: "Dispatch",
  quality: "Quality",
  "customer-care": "Care",
  sales: "Sales",
  retention: "Retention",
  cleaner: "The crew",
  you: "You",
};

export const EXECUTION_WORDS: Record<Execution, string> = {
  scheduled: "Scheduled",
  in_progress: "In progress",
  submitted: "Submitted",
  completed: "Completed",
  canceled: "Cancelled",
};

export type Tone = "neutral" | "info" | "success" | "warning" | "danger";

/** Quality's state in a few words, and whether it is settled. Blocked and failed are never shown as passed. */
export const QUALITY_LOOK: Record<Quality, { label: string; short: string; tone: Tone }> = {
  not_submitted: { label: "Not submitted yet", short: "–", tone: "neutral" },
  pending: { label: "Waiting for review", short: "…", tone: "info" },
  reviewing: { label: "Quality is reviewing", short: "…", tone: "info" },
  needs_evidence: { label: "Waiting on evidence", short: "?", tone: "warning" },
  concern: { label: "Concern found", short: "!", tone: "danger" },
  human_decision: { label: "Needs a person's decision", short: "!", tone: "warning" },
  complete: { label: "Reviewed", short: "✓", tone: "success" },
  blocked: { label: "Not reviewed: blocked", short: "×", tone: "danger" },
  failed: { label: "Not reviewed: review failed", short: "×", tone: "danger" },
};

export const ASSIGNMENT_WORDS: Record<string, string> = {
  unassigned: "Nobody assigned",
  awaiting_approval: "Waiting for your approval",
  offered: "Offered, not accepted",
  partially_accepted: "Partly accepted",
  accepted: "Fully accepted",
};

export const PAYMENT_WORDS: Record<string, string> = { not_invoiced: "Not invoiced", unpaid: "Invoice unpaid", paid: "Paid", refunded: "Refunded" };
export const CLEANER_PAY_WORDS: Record<string, string> = { not_calculated: "Not calculated", unreviewed: "Calculated, not approved", approved: "Approved", paid: "Paid out" };
export const CUSTOMER_WORDS: Record<string, string> = { no_feedback: "No feedback", satisfied: "Satisfied", concern: "Raised a concern" };

/** The board's columns, in the order work moves. Quality is on each card, never a column. */
export const STAGES: { id: Stage; label: string; hint: string }[] = [
  { id: "unconfirmed", label: "Not confirmed", hint: "At least one required place is not accepted." },
  { id: "confirmed", label: "Confirmed", hint: "Every place is accepted; nobody has checked in." },
  { id: "in_progress", label: "In progress", hint: "A cleaner checked in, or the office started it." },
  { id: "submitted", label: "Submitted", hint: "The crew submitted; a person has not closed it." },
  { id: "completed", label: "Completed", hint: "Closed by a person. Closing approves no pay." },
];

/** What each summary figure counts. They overlap, so they are never added up. */
export const SUMMARY_DEFS: { key: "scheduled" | "awaitingConfirmation" | "inProgress" | "qualityPending" | "needsAttention" | "completed"; label: string; def: string }[] = [
  { key: "scheduled", label: "Scheduled", def: "Every visit in the day that is not cancelled." },
  { key: "awaitingConfirmation", label: "Not confirmed", def: "Not completed, and at least one required place is not accepted." },
  { key: "inProgress", label: "In progress", def: "A cleaner checked in (or the office started it) and the crew has not all submitted." },
  { key: "qualityPending", label: "Quality pending", def: "Submitted, and Quality has not concluded: waiting, reviewing or waiting on evidence." },
  { key: "needsAttention", label: "Needs attention", def: "At least one reason a person is needed now. Each reason is listed on the visit." },
  { key: "completed", label: "Completed", def: "Closed by a person." },
];

// ── A missing check-in ──────────────────────────────────────────────────────────────────────────────

/** When each step comes due and where asking the cleaner stands, from the server's one arrival clock (convex/lib/dispatch/arrival.ts). */
export type CheckInSteps = { deadlineAt: number; contactAt: number; alertAt: number; noShowAt: number; moved: boolean; ask: string; askWhy: string | null; askedAt: number | null };

/** What Dispatch does next about a cleaner who has not checked in, and when. A text is only said to have gone when it went. */
export function stepWords(steps: CheckInSteps, clockOf: (at: number) => string, now: number): { words: string; problem: boolean } {
  const why = steps.askWhy ? ` ${steps.askWhy.replace(/\.?$/, ".")}` : "";
  const after = now < steps.alertAt ? `You're told at ${clockOf(steps.alertAt)}` : now < steps.noShowAt ? `A no-show can be decided from ${clockOf(steps.noShowAt)}` : "The full wait has passed";
  switch (steps.ask) {
    case "delivered":
    case "sent":
      return { words: `Asked at ${clockOf(steps.askedAt ?? steps.contactAt)}${steps.ask === "sent" ? ", delivery not confirmed" : ""}. ${after} if there is still no check-in.`, problem: false };
    case "queued":
      return { words: "The text asking them has not gone yet.", problem: false };
    case "held":
      return { words: `The text asking them is waiting.${why}`, problem: true };
    case "awaiting_review":
      return { words: "The text asking them waits for your approval.", problem: true };
    case "failed":
      return { words: `The text asking them did not go.${why} Call them.`, problem: true };
    case "unknown":
      return { words: `Nobody knows whether the text asking them went. Call them.`, problem: true };
    case "blocked":
      return { words: `Nobody has asked them.${why || " The text could not be sent."} Call them.`, problem: true };
    default:
      return { words: `Dispatch asks them at ${clockOf(steps.contactAt)} if there is no check-in.`, problem: false };
  }
}

/** What a cleaner told us before arriving, each as its own fact with its own time. */
export function saidWords(member: { acceptedAt?: number | null; reconfirmed?: { at: number; via: string } | null; departed?: { at: number; via: string; etaAt?: number } | null }, when: (at: number) => string, clockOf: (at: number) => string): string[] {
  const how: Record<string, string> = { link: "on their link", text: "by text", my_work: "in My Work", office: "to the office" };
  return [
    ...(member.acceptedAt ? [`Accepted ${when(member.acceptedAt)}`] : []),
    ...(member.reconfirmed ? [`Said they’re still coming ${when(member.reconfirmed.at)}, ${how[member.reconfirmed.via] ?? member.reconfirmed.via}`] : []),
    ...(member.departed ? [`Said they’re on the way ${when(member.departed.at)}, ${how[member.departed.via] ?? member.departed.via}${member.departed.etaAt ? `, there about ${clockOf(member.departed.etaAt)}` : ""}`] : []),
  ];
}

// ── The board, and the order Previous and Next follow ──────────────────────────────────────────────

export type Column<T> = { id: string; label: string; hint: string; visits: T[] };
/** The board's columns, each with its visits in the list's own order. Cancelled visits only have one when they are asked for. */
export function boardColumns<T extends VisitLike>(visits: T[]): Column<T>[] {
  const cancelled = visits.filter((v) => v.cancelled);
  return [...STAGES.map((s) => ({ ...s, visits: visits.filter((v) => !v.cancelled && v.field.stage === s.id) })), ...(cancelled.length ? [{ id: "cancelled", label: "Cancelled", hint: "Cancelled visits.", visits: cancelled }] : [])];
}

/** The visits in the order a person sees them: down the list, or down each of the board's columns in turn. */
export const inViewOrder = <T extends VisitLike>(visits: T[], view: ViewMode): T[] => (view === "board" ? boardColumns(visits).flatMap((column) => column.visits) : visits);

/**
 * Where a visit sits among them, and who is either side. One that has just left the list keeps its old place (`was`), so
 * Next goes on to the visit that took it: work through what needs attention and none is passed over.
 */
export function placeIn<T extends { jobId: string }>(order: T[], jobId: string, was: number | null): { index: number; previous: T | null; next: T | null } {
  const index = order.findIndex((v) => v.jobId === jobId);
  if (index >= 0) return { index, previous: order[index - 1] ?? null, next: order[index + 1] ?? null };
  const gap = Math.min(was ?? 0, order.length);
  return { index: -1, previous: order[gap - 1] ?? null, next: order[gap] ?? null };
}

// ── Filters ─────────────────────────────────────────────────────────────────────────────────────────

export type Filters = { area: string; team: string; service: string; status: string; quality: string; attention: boolean };
export const NO_FILTERS: Filters = { area: "all", team: "all", service: "all", status: "all", quality: "all", attention: false };

export const STATUS_OPTIONS = [{ id: "all", label: "Any status" }, ...STAGES.map((s) => ({ id: s.id, label: s.label })), { id: "cancelled", label: "Cancelled" }];

/** Quality groups a person filters by. Blocked and failed are one "not reviewed" group: both wait on a person. */
export const QUALITY_OPTIONS: { id: string; label: string; states: Quality[] }[] = [
  { id: "all", label: "Any Quality", states: [] },
  { id: "not_submitted", label: "Not submitted", states: ["not_submitted"] },
  { id: "waiting", label: "Waiting or reviewing", states: ["pending", "reviewing"] },
  { id: "needs_evidence", label: "Waiting on evidence", states: ["needs_evidence"] },
  { id: "decision", label: "Needs a decision", states: ["concern", "human_decision"] },
  { id: "not_reviewed", label: "Not reviewed (blocked or failed)", states: ["blocked", "failed"] },
  { id: "complete", label: "Reviewed", states: ["complete"] },
];

export function matches(visit: VisitLike, filters: Filters, teams: { id: string; cleanerIds: string[] }[]): boolean {
  if (filters.attention && visit.field.attention.length === 0) return false;
  if (filters.area !== "all" && visit.field.area.id !== filters.area) return false;
  if (filters.service !== "all" && visit.serviceType !== filters.service) return false;
  if (filters.status !== "all") {
    if (filters.status === "cancelled") {
      if (!visit.cancelled) return false;
    } else if (visit.cancelled || visit.field.stage !== filters.status) return false;
  }
  if (filters.quality !== "all") {
    const group = QUALITY_OPTIONS.find((q) => q.id === filters.quality);
    if (group && !group.states.includes(visit.field.dims.quality.state)) return false;
  }
  if (filters.team !== "all") {
    const team = teams.find((t) => t.id === filters.team);
    if (!team || !visit.crew.some((member) => team.cleanerIds.includes(member.cleanerId))) return false;
  }
  return true;
}

/** Cancelled visits only show when asked for, so they never crowd a day that is still running. */
export function visible<T extends VisitLike>(visits: T[], filters: Filters, teams: { id: string; cleanerIds: string[] }[]): T[] {
  return visits.filter((visit) => (filters.status === "cancelled" || !visit.cancelled) && matches(visit, filters, teams)).sort(byUrgency);
}

/** The visits a person is looking for by typing: the client, the address, who is on it or was asked, and the service. */
export function searchVisits<T extends Searchable>(visits: T[], text: string): T[] {
  const words = text.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return visits;
  return visits.filter((visit) => {
    const said = [visit.customer, visit.field.street, visit.field.propertyLabel, visit.serviceType, ...visit.crew.map((member) => member.name), ...(visit.offers ?? []).map((offer) => offer.name)].filter(Boolean).join(" ").toLowerCase();
    return words.every((word) => said.includes(word));
  });
}
type Searchable = { customer?: string | null; serviceType: string; crew: { name: string }[]; offers?: { name: string }[]; field: { street?: string | null; propertyLabel?: string | null } };

/**
 * The ways to look at a day, each with how many it holds under the other filters. They are the status filter and "needs
 * attention", so a link made with either opens the same view. Cancelled visits have one only on a day that has some.
 */
export type DayView = { id: string; label: string; hint: string; count: number };
export function dayViews(visits: VisitLike[], filters: Filters, teams: { id: string; cleanerIds: string[] }[]): DayView[] {
  const held = (over: Partial<Filters>) => visible(visits, { ...filters, status: "all", attention: false, ...over }, teams).length;
  return [
    { id: "attention", label: "Needs attention", hint: "At least one reason a person is needed now. Each reason is on the visit.", count: held({ attention: true }) },
    { id: "all", label: "All", hint: "Every visit in the day that is not cancelled.", count: held({}) },
    ...STAGES.map((stage) => ({ id: stage.id as string, label: stage.label, hint: stage.hint, count: held({ status: stage.id }) })),
    ...(visits.some((visit) => visit.cancelled) || filters.status === "cancelled" ? [{ id: "cancelled", label: "Cancelled", hint: "Cancelled visits.", count: held({ status: "cancelled" }) }] : []),
  ];
}
export const dayViewOf = (filters: Filters): string => (filters.status !== "all" ? filters.status : filters.attention ? "attention" : "all");
/** The filters a view doesn't already say: what the Filters button counts. */
export const extraFilters = (filters: Filters): number => activeFilterCount(filters) - (filters.status !== "all" ? 1 : 0) - (filters.attention && filters.status === "all" ? 1 : 0);

/** Needs attention first, then by start. Completed sinks below what is still running. */
export function byUrgency(a: VisitLike, b: VisitLike): number {
  const rank = (v: VisitLike) => (v.field.attention.length > 0 ? 0 : v.field.dims.execution === "completed" || v.cancelled ? 2 : 1);
  return rank(a) - rank(b) || a.startsAt - b.startsAt;
}

export function activeFilterCount(filters: Filters): number {
  return (Object.keys(NO_FILTERS) as (keyof Filters)[]).filter((key) => filters[key] !== NO_FILTERS[key]).length;
}

/** Reads filters and the view from the address, so a link or a reload opens the same screen. Unknown values fall back. */
export function readParams(params: URLSearchParams): { view: ViewMode; selected: string | null; filters: Filters; day: string | null } {
  const view = params.get("view");
  return {
    view: view === "board" || view === "list" || view === "map" ? view : "map",
    selected: params.get("visit"),
    day: /^\d{4}-\d{2}-\d{2}$/.test(params.get("day") ?? "") ? params.get("day") : null,
    filters: {
      area: params.get("area") ?? "all",
      team: params.get("team") ?? "all",
      service: params.get("service") ?? "all",
      status: STATUS_OPTIONS.some((s) => s.id === params.get("status")) ? params.get("status")! : "all",
      quality: QUALITY_OPTIONS.some((q) => q.id === params.get("quality")) ? params.get("quality")! : "all",
      attention: params.get("attention") === "1",
    },
  };
}

export function writeParams(base: URLSearchParams, next: { view?: ViewMode; selected?: string | null; filters?: Filters; day?: string | null }): URLSearchParams {
  const out = new URLSearchParams(base.toString());
  const put = (key: string, value: string | null | undefined, fallback: string | null) => {
    if (value === undefined) return;
    if (value === null || value === fallback) out.delete(key);
    else out.set(key, value);
  };
  put("view", next.view, "map");
  put("visit", next.selected, null);
  put("day", next.day, null);
  if (next.filters) {
    put("area", next.filters.area, "all");
    put("team", next.filters.team, "all");
    put("service", next.filters.service, "all");
    put("status", next.filters.status, "all");
    put("quality", next.filters.quality, "all");
    put("attention", next.filters.attention ? "1" : null, null);
  }
  return out;
}

// ── Markers ─────────────────────────────────────────────────────────────────────────────────────────

/**
 * A marker's shape says its state without colour: a diamond needs attention, a dashed ring is not confirmed,
 * a ring is confirmed, a filled circle is in progress, a square is submitted, a filled square is completed.
 */
export type Shape = "diamond" | "dashed" | "ring" | "dot" | "square" | "filled_square" | "cross";
export const SHAPE_WORDS: Record<Shape, string> = {
  diamond: "Needs attention",
  dashed: "Not confirmed",
  ring: "Confirmed",
  dot: "In progress",
  square: "Submitted",
  filled_square: "Completed",
  cross: "Cancelled",
};

export function shapeOf(visit: VisitLike): Shape {
  if (visit.cancelled) return "cross";
  if (visit.field.attention.length > 0) return "diamond";
  switch (visit.field.stage) {
    case "unconfirmed":
      return "dashed";
    case "in_progress":
      return "dot";
    case "submitted":
      return "square";
    case "completed":
      return "filled_square";
    default:
      return "ring";
  }
}

/** The worst of several visits at one place: attention first, then the order work moves. */
const SHAPE_RANK: Shape[] = ["diamond", "dashed", "dot", "ring", "square", "filled_square", "cross"];
export function worstShape(visits: VisitLike[]): Shape {
  return visits.map(shapeOf).sort((a, b) => SHAPE_RANK.indexOf(a) - SHAPE_RANK.indexOf(b))[0] ?? "ring";
}

/** What a screen reader hears for a marker. Never an access code, a private note, or pay. */
export function markerLabel(visits: (VisitLike & { customer?: string | null })[], clockOf: (at: number) => string): string {
  if (visits.length === 1) {
    const v = visits[0]!;
    return `${v.customer ?? "Customer"}, ${v.serviceType}, ${clockOf(v.startsAt)}. ${SHAPE_WORDS[shapeOf(v)]}. Quality: ${QUALITY_LOOK[v.field.dims.quality.state].label}.`;
  }
  const attention = visits.filter((v) => v.field.attention.length > 0).length;
  return `${visits.length} visits at one property${attention ? `, ${attention} need attention` : ""}.`;
}

// ── Projection, stacking and clustering ─────────────────────────────────────────────────────────────

const TILE = 256;

/** Web Mercator world pixels at a zoom level: the space Google Maps draws in. */
export function worldPixel(point: { lat: number; lng: number }, zoom: number): { x: number; y: number } {
  const scale = TILE * 2 ** zoom;
  const sin = Math.min(Math.max(Math.sin((point.lat * Math.PI) / 180), -0.9999), 0.9999);
  return { x: ((point.lng + 180) / 360) * scale, y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * scale };
}

/** The point a world pixel is at: worldPixel, the other way round. */
export function pointAt(pixel: { x: number; y: number }, zoom: number): { lat: number; lng: number } {
  const scale = TILE * 2 ** zoom;
  return { lng: (pixel.x / scale) * 360 - 180, lat: (180 / Math.PI) * Math.atan(Math.sinh(Math.PI - (2 * Math.PI * pixel.y) / scale)) };
}

/**
 * Where the middle of the map has to be for a point to be well inside the part of it that shows, moving no further than
 * that takes. `right` is how much of the map's right side something covers. Null when the point already shows, or when
 * next to nothing of the map does.
 */
export function broughtIn(point: { lat: number; lng: number }, middle: { lat: number; lng: number }, zoom: number, box: { w: number; h: number; right?: number }): { lat: number; lng: number } | null {
  if (box.w - (box.right ?? 0) < 96) return null;
  const from = worldPixel(middle, zoom);
  const to = worldPixel(point, zoom);
  const shift = (away: number, size: number, covered = 0) => {
    const at = away + size / 2;
    const end = size - covered;
    if (at >= 28 && at <= end - 28) return 0;
    const inside = end <= 144 ? end / 2 : Math.min(Math.max(at, 72), end - 72);
    return at - inside;
  };
  const [x, y] = [shift(to.x - from.x, box.w, box.right), shift(to.y - from.y, box.h)];
  return x || y ? pointAt({ x: from.x + x, y: from.y + y }, zoom) : null;
}

/** Visits at one property share one marker, so a second visit is never hidden under the first. */
export type Stack<T> = { propertyId: string; point: { lat: number; lng: number }; visits: T[] };

export function stacks<T extends VisitLike>(visits: T[]): Stack<T>[] {
  const by = new Map<string, Stack<T>>();
  for (const visit of visits) {
    if (!visit.field.point) continue;
    const found = by.get(visit.field.propertyId);
    if (found) found.visits.push(visit);
    else by.set(visit.field.propertyId, { propertyId: visit.field.propertyId, point: visit.field.point, visits: [visit] });
  }
  return [...by.values()];
}

export type Cluster<T> = { key: string; point: { lat: number; lng: number }; stacks: Stack<T>[]; count: number };

/** Above this zoom nothing is clustered: every property has its own marker. */
export const CLUSTER_MAX_ZOOM = 15;

/**
 * Groups property stacks that would overlap on screen into one cluster, by a grid in world pixels. Pure and
 * stable: the same visits at the same zoom give the same clusters, so an update never shuffles the map.
 */
export function cluster<T extends VisitLike>(items: Stack<T>[], zoom: number, cellPx = 56): Cluster<T>[] {
  if (zoom > CLUSTER_MAX_ZOOM) return items.map((s) => ({ key: `p:${s.propertyId}`, point: s.point, stacks: [s], count: s.visits.length }));
  const cells = new Map<string, Stack<T>[]>();
  for (const item of items) {
    const p = worldPixel(item.point, zoom);
    const key = `${Math.floor(p.x / cellPx)}:${Math.floor(p.y / cellPx)}`;
    const found = cells.get(key);
    if (found) found.push(item);
    else cells.set(key, [item]);
  }
  const out: Cluster<T>[] = [];
  for (const [key, members] of cells) {
    members.sort((a, b) => a.propertyId.localeCompare(b.propertyId));
    if (members.length === 1) {
      const only = members[0]!;
      out.push({ key: `p:${only.propertyId}`, point: only.point, stacks: [only], count: only.visits.length });
      continue;
    }
    const lat = members.reduce((sum, m) => sum + m.point.lat, 0) / members.length;
    const lng = members.reduce((sum, m) => sum + m.point.lng, 0) / members.length;
    out.push({ key: `c:${zoom}:${key}`, point: { lat, lng }, stacks: members, count: members.reduce((sum, m) => sum + m.visits.length, 0) });
  }
  return out.sort((a, b) => a.key.localeCompare(b.key));
}

export type Box = { north: number; south: number; east: number; west: number };

/** The box around these points, or null with none. One point gets a small box so the map does not zoom to a rooftop. */
export function boundsOf(points: { lat: number; lng: number }[], pad = 0.004): Box | null {
  if (points.length === 0) return null;
  let north = -90;
  let south = 90;
  let east = -180;
  let west = 180;
  for (const p of points) {
    north = Math.max(north, p.lat);
    south = Math.min(south, p.lat);
    east = Math.max(east, p.lng);
    west = Math.min(west, p.lng);
  }
  if (north - south < pad * 2) {
    north += pad;
    south -= pad;
  }
  if (east - west < pad * 2) {
    east += pad;
    west -= pad;
  }
  return { north, south, east, west };
}

/** Miles to meters, for coverage circles. Straight-line, as coverage itself measures it. */
export const metersOf = (miles: number) => miles * 1609.344;
