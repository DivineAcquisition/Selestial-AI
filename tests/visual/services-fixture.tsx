/**
 * The Services pages, as the test backend answered them (tests/fixtures/serviceScreens.json, written by
 * convex/serviceScreens.test.ts with SERVICE_SCREENS_OUT). `?at=` picks the moment: a price waits (the default), several do, none
 * does, a draft is being changed, or there is nothing yet; `?role=manager` and `?role=office` answer as those people. A press that
 * saves changes the answers here as the server would, so a page can be followed from one press to the next. Nothing leaves the page.
 */
import { usePathname } from "next/navigation";

import { BriefView, ResearchHome } from "@/components/app/services/research";
import { ChangeReview, ChangesList } from "@/components/app/services/changes";
import { ImportReview } from "@/components/app/services/imports";
import { NewService } from "@/components/app/services/new";
import { PricingSetup } from "@/components/app/services/setup";
import { PricingStudio } from "@/components/app/services/studio";
import { ReviewAll } from "@/components/app/services/review-all";
import { ServicePage } from "@/components/app/services/service";
import { ServicesHome } from "@/components/app/services/home";
import { shortPrice, usualJob } from "../../convex/lib/services/card";
import { checkSpec, quote } from "../../convex/lib/services/engine";
import { canonical, describeChanges, priceComparison, submissionProblems } from "../../convex/lib/services/store";
import type { Spec } from "../../convex/lib/services/spec";
import records from "../fixtures/serviceScreens.json";

// The records are read by name, in the shapes the pages ask for; the pages' own types are checked where they ask.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
const all = records as Any;
export const serviceIds = all.ids as Record<string, string>;
type Args = Record<string, string>;
type Answers = Record<string, unknown>;

let version = 0;
/** The same question gets the same answer until something is saved, as a live query does. */
const kept = <T,>(ask: (args: Args) => T) => {
  const seen = new Map<string, T>();
  let at = version;
  return (args: Args) => {
    if (at !== version) {
      seen.clear();
      at = version;
    }
    const key = JSON.stringify(args);
    if (!seen.has(key)) seen.set(key, ask(args));
    return seen.get(key)!;
  };
};

const momentOf = (role: string, params: URLSearchParams): string => params.get("at") ?? (role === "manager" ? "manager" : role === "office" ? "office" : "waiting");
const nameOf = (id: string) => Object.keys(serviceIds).find((key) => serviceIds[key] === id) ?? "std";
/** Each service as it is right now, by its id: the recorded one, changed by what was pressed since. */
const now = new Map<string, Any>();
let base: Any = null;
const recordOf = (id: string, name: string) => base.each?.[nameOf(id)]?.[name] ?? all.moments.waiting.each[nameOf(id)]?.[name];
const viewOf = (id: string): Any => {
  if (!now.has(id)) now.set(id, structuredClone(recordOf(id, "services:service")));
  return now.get(id);
};
const put = (id: string, patch: object) => {
  now.set(id, { ...viewOf(id), ...patch });
  version += 1;
};

function review(id: string) {
  const view = viewOf(id);
  const { draft, live, waiting } = view;
  const open = waiting && waiting.kind === "publish" ? { id: waiting.id, state: waiting.state, hash: waiting.hash, fromThisDraft: true, submittedAt: waiting.submittedAt, version: 4 } : null;
  const shared = { live: live ? { version: live.version } : null, forms: view.forms, openChange: open, canPublish: view.canPublish, canSubmit: view.canDraft };
  if (!draft) return { draft: null, ...shared };
  const recorded = recordOf(id, "services:reviewPreview")?.draft ?? all.moments.waiting.each.std["services:reviewPreview"].draft;
  return {
    draft: { ...recorded, revision: draft.revision, sameAsLive: live !== null && canonical(live.spec) === canonical(draft.spec), changes: describeChanges(live?.spec ?? null, draft.spec), prices: priceComparison(live?.spec ?? null, draft.spec), blockers: submissionProblems(draft.spec), warnings: checkSpec(draft.spec).filter((p) => p.severity === "warning").map((p) => p.message) },
    ...shared,
  };
}

/** The catalog, with what was pressed since on each card. */
function catalog(role: string) {
  const recorded = base["services:catalog"];
  return {
    ...recorded,
    services: recorded.services.map((row: Any) => {
      if (!now.has(row.id)) return row;
      const view = viewOf(row.id);
      const spec: Spec | null = view.live?.spec ?? view.draft?.spec ?? null;
      return { ...row, status: view.service.status, waiting: role === "office" ? null : view.waiting, openChange: view.waiting ? { id: view.waiting.id, state: view.waiting.state, effectiveAt: null } : null, draft: view.draft ? { ...(row.draft ?? {}), revision: view.draft.revision, name: view.draft.spec.name, by: view.draft.by, blockers: submissionProblems(view.draft.spec).length, changed: view.live !== null && canonical(view.live.spec) !== canonical(view.draft.spec), priced: true } : null, price: spec ? shortPrice(spec) : row.price };
    }),
  };
}

export function serviceAnswers(role: string, params: URLSearchParams): Answers {
  const at = momentOf(role, params);
  // `at=writing`: Selestial is writing three, and one is there. `at=import-working`, `at=import-ready`: a price list being sorted, and sorted.
  base = structuredClone(all.moments[at] ?? (at === "writing" ? all.moments.first : all.moments.waiting));
  const adding = all.moments.adding;
  const first = at === "first" || at === "writing";
  const workspace = base["configure:workspace"];
  if (at === "first" || at === "writing") {
    base["configure:workspace"] = { ...workspace, ready: true, preparing: ["Standard clean", "Deep clean", "Move-out clean"], cards: workspace.cards.map((card: Any) => (card.kind === "services" && at === "writing" ? { ...card, status: "preparing" } : card)) };
    base["services:startingPoint"] = { ...base["services:startingPoint"], known: base["services:startingPoint"].known.map((fact: Any) => ({ ...fact, provenance: "confirmed", from: "you", value: fact.key === "company.areas" ? "Chicago" : fact.key === "services.categories" ? "Homes" : fact.value })) };
  }
  if (at === "writing") {
    const row = all.moments.waiting["services:catalog"].services.find((one: Any) => one.id === serviceIds.windows);
    base["services:catalog"] = { ...base["services:catalog"], services: [{ ...row, name: "Standard clean", draft: { ...row.draft, name: "Standard clean" } }] };
  }
  const costs = params.get("costs");
  if (costs === "none") base["services:profile"] = { ...base["services:profile"], setupCompletedAt: null, costs: { ...all.moments.waiting["services:profile"].costs, pay: null, floorMarginPercent: null, targetMarginPercent: null, suppliesPerVisitCents: null, travelPerVisitCents: null, paymentFeePercent: null } };
  // `clash=1`: someone else saves first, the first time something is saved. `concern=1`: Dispatch isn't sure about what was sent.
  if (params.get("concern") === "1") {
    const view = viewOf(serviceIds.std!);
    const spec: Spec = { ...view.draft.spec, pricing: { ...view.draft.spec.pricing, baseLaborMinutes: 330 } };
    const checks = view.waiting.checks.map((check: Any) => (check.agent === "dispatch" ? { ...check, status: "concern", title: "Dispatch: timing or staffing may not hold", detail: "A usual visit runs about 7 h on site with 1 cleaner, past the 6 h limit.", suggestion: { label: "Set the default crew to 2", field: "team.crewSize", value: 2 } } : check));
    now.set(serviceIds.std!, { ...view, draft: { ...view.draft, spec }, waiting: { ...view.waiting, checks } });
  }
  // A moment recorded for the Owner, read by a Manager: the same draft, with no costs and nobody's yes but the Owner's.
  if (role === "manager" && params.get("at") === "changing") now.set(serviceIds.std!, { ...viewOf(serviceIds.std!), canPublish: false, owner: "Rae" });
  if (params.get("turnover") === "calm") now.set(serviceIds.turnover!, { ...viewOf(serviceIds.turnover!), waiting: null, draft: null });
  const seen = kept(() => catalog(role));
  return {
    "services:catalog": seen,
    "services:startingPoint": base["services:startingPoint"],
    "services:profile": base["services:profile"],
    "services:changes": base["services:changes"],
    "services:studio": first ? { services: [], canSeeCosts: true } : base["services:studio"],
    "configure:workspace": base["configure:workspace"],
    "services:service": kept((args) => viewOf(args.serviceId!)),
    "services:reviewPreview": kept((args) => review(args.serviceId!)),
    "services:assistant": kept((args) => (params.get("talked") === "1" ? { conversationId: "conversation_visual" } : recordOf(args.serviceId!, "services:assistant"))),
    "services:draftEdits": kept(() => (params.get("talked") === "1" ? [{ id: "edit_1", at: base.now ?? all.now, summary: ["Each extra bedroom: $25.00 → $30.00."], parts: ["Pricing"], conversationId: "conversation_visual", undone: null, canUndo: true, keptIfUndone: [] }] : [])),
    "services:change": kept((args) => Object.values(all.moments[at]?.each ?? all.moments.waiting.each).concat(Object.values(all.moments.waiting.each)).map((row: Any) => row["services:change"]).find((change: Any) => change?.id === args.changeId) ?? all.moments.waiting.each.std["services:change"]),
    "propertyPrices:forService": kept((args) => recordOf(args.serviceId!, "propertyPrices:forService")),
    "servicesImports:list": adding["servicesImports:list"],
    "servicesImports:get": at === "import-working" ? adding["import:working"] : adding["import:ready"],
    "servicesResearch:briefs": adding["servicesResearch:briefs"],
    "servicesResearch:brief": adding["servicesResearch:brief"],
    "chat:researchChats": [],
    "coverage:view": { radii: [{ label: "Chicago", miles: 20 }], serviceAreas: [] },
    "customers:list": [{ _id: "customer_1", name: "Priya Shah" }, { _id: "customer_2", name: "Hannah Reed" }],
    "customers:get": { customer: { _id: "customer_1", name: "Priya Shah" }, properties: [{ _id: "property_1", label: "Lake Cottage", status: "active", address: { line1: "4 Shore Road", city: "Evanston", postalCode: "60201" } }] },
  };
}

const calm = (id: string) => {
  const view = viewOf(id);
  const next = view.draft?.spec ?? view.live?.spec;
  const priced = quote(next, usualJob(next).input).totalCents;
  put(id, { waiting: null, draft: null, live: { version: (view.live?.version ?? 0) + 1, spec: next, hash: "live" }, service: { ...view.service, status: "active", publishedVersion: (view.live?.version ?? 0) + 1 }, priced });
};
let clashed = false;

/** What each press gets back, and what it changes. */
export const serviceCalls: Record<string, (answers: Answers, args: Any) => unknown> = {
  "services:editLive": (_answers, { serviceId }) => {
    const view = viewOf(serviceId);
    put(serviceId, { draft: { spec: view.live.spec, revision: 1, baseVersion: view.live.version, step: "basics", updatedAt: Date.now(), by: "Rae Owner", rollbackOf: null } });
    return { revision: 1 };
  },
  "services:saveDraft": (_answers, { serviceId, spec, expectedRevision }) => {
    const view = viewOf(serviceId);
    if (new URLSearchParams(window.location.search).get("clash") === "1" && !clashed) {
      clashed = true;
      const theirs = structuredClone(view.draft.spec);
      if (theirs.pricing.method === "bed_bath") theirs.pricing.perBedroomCents = 2800;
      put(serviceId, { draft: { ...view.draft, spec: theirs, revision: view.draft.revision + 1, by: "Dana Cruz", updatedAt: Date.now() } });
      return { ok: false, conflict: { revision: view.draft.revision + 1, by: "Dana Cruz", at: Date.now() }, message: "" };
    }
    if (expectedRevision !== view.draft.revision) return { ok: false, conflict: { revision: view.draft.revision, by: "Dana Cruz", at: Date.now() }, message: "" };
    put(serviceId, { draft: { ...view.draft, spec, revision: view.draft.revision + 1, updatedAt: Date.now(), by: "Rae Owner" }, waiting: view.waiting?.kind === "publish" ? null : view.waiting });
    return { ok: true, revision: view.draft.revision + 1, changed: true };
  },
  "services:discardDraft": (_answers, { serviceId }) => {
    put(serviceId, { draft: null });
    return { removed: false };
  },
  "services:approve": (_answers, { changeId }) => {
    const id = [...Object.values(serviceIds)].find((one) => all.moments.waiting.each[nameOf(one)] && viewOf(one)?.waiting?.id === changeId);
    if (id) {
      if (viewOf(id).waiting.kind === "publish") calm(id);
      else put(id, { waiting: null, service: { ...viewOf(id).service, status: viewOf(id).waiting.kind === "archive" ? "archived" : "active" }, stoppedAt: Date.now() });
    }
    return { state: "published" };
  },
  "services:publishDraft": (_answers, { serviceId, effectiveAt }) => {
    calm(serviceId);
    return { state: effectiveAt ? "scheduled" : "published", version: viewOf(serviceId).live.version };
  },
  "services:submit": (_answers, { serviceId, reason }) => {
    const { waiting } = all.moments.manager.each.std["services:service"];
    put(serviceId, { waiting: { ...waiting, reason } });
    return { changeId: waiting.id };
  },
  "services:withdraw": () => {
    for (const id of Object.values(serviceIds)) if (now.get(id)?.waiting) put(id, { waiting: null });
    return null;
  },
  "services:returnChange": () => {
    for (const id of Object.values(serviceIds)) if (now.get(id)?.waiting) put(id, { waiting: null });
    return null;
  },
  "services:applySuggestion": (_answers, { serviceId, value }) => {
    const view = viewOf(serviceId);
    put(serviceId, { waiting: null, draft: { ...view.draft, revision: view.draft.revision + 1, spec: { ...view.draft.spec, team: { ...view.draft.spec.team, crewSize: value, maxCrew: Math.max(view.draft.spec.team.maxCrew, value) } } } });
    return { revision: 9 };
  },
  "services:requestArchive": (_answers, { serviceId, reason, restore }) => {
    const { waiting } = all.moments.waiting.each.std["services:service"];
    put(serviceId, { waiting: { ...waiting, id: "change_archive", kind: restore ? "restore" : "archive", reason, now: null, usual: null, changes: [], prices: [], checks: [], mine: true } });
    return { changeId: "change_archive" };
  },
  "services:startRollback": (_answers, { serviceId }) => {
    const view = viewOf(serviceId);
    put(serviceId, { waiting: null, draft: { spec: view.live.spec, revision: 1, baseVersion: view.live.version, step: "review", updatedAt: Date.now(), by: "Rae Owner", rollbackOf: 2 } });
    return { ok: true };
  },
  "services:startDraft": () => ({ serviceId: serviceIds.windows, revision: 1 }),
  "services:undoEdit": () => ({ reverted: ["Pricing"], kept: [], revision: 3 }),
  "services:saveProfile": (answers, args) => {
    const profile = answers["services:profile"] as Any;
    answers["services:profile"] = { ...profile, ...args, revision: args.expectedRevision + 1, setupCompletedAt: profile.setupCompletedAt ?? Date.now() };
    return { revision: args.expectedRevision + 1, research: null };
  },
  "chat:send": () => ({ conversationId: "conversation_visual" }),
  "propertyPrices:propose": () => ({ changeId: all.moments.waiting.each.std["services:change"].id }),
  "servicesImports:create": () => ({ importId: serviceIds.importId, state: "review", error: null }),
};

/** Links inside Services move without a reload, as they do in the app, so a page keeps what was typed on the last one. */
export function softLinks() {
  document.addEventListener("click", (event) => {
    const link = (event.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
    if (!link || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || link.target) return;
    const to = new URL(link.href);
    if (to.origin !== window.location.origin || !to.pathname.startsWith("/app/services") || (to.hash && to.pathname === window.location.pathname)) return;
    event.preventDefault();
    window.history.pushState(null, "", `${to.pathname}${to.search}${to.hash}`);
    window.scrollTo(0, 0);
  });
}

/** Every page under /app/services, by its address, as the app routes them. */
export function ServicesApp() {
  const [, , , page, id] = (usePathname() ?? "").split("/");
  if (!page) return <ServicesHome />;
  if (page === "new") return <NewService />;
  if (page === "review") return <ReviewAll />;
  if (page === "studio") return <PricingStudio />;
  if (page === "setup") return <PricingSetup />;
  if (page === "research") return id ? <BriefView briefId={id} /> : <ResearchHome />;
  if (page === "changes") return id ? <ChangeReview changeId={id} /> : <ChangesList />;
  if (page === "imports") return <ImportReview importId={id ?? ""} />;
  return <ServicePage key={page} serviceId={page} />;
}
