/**
 * The Residential playbook and the screens around a visit at a home, for tests/visual/residential.mjs: the app's own
 * components over what the real queries answered (tests/fixtures/residentialScreens.json). `#screen` picks one. The
 * preview is worked out here by the same timing and checks the server uses, so changing a value changes it.
 */
import { useState } from "react";
import { createRoot } from "react-dom/client";

import { CompanyProvider } from "@/components/app/company";
import { useNow } from "@/components/app/use-now";
import { VisitActionsProvider, useLinkActions } from "@/components/cleaner/visit-actions";
import { VisitView } from "@/components/cleaner/visit-page";
import { VisitInspector } from "@/components/app/screens/dispatch/live/inspector";
import type { Tab } from "@/components/app/screens/dispatch/live/glance";
import { ReadinessPanel } from "@/components/app/screens/dispatch/readiness";
import { ResidentialPlaybook } from "@/components/app/screens/dispatch/residential-playbook";

import { localDate } from "@/lib/app/format";

import { examples, textCounts } from "../../convex/lib/dispatch/cadence";
import { checkedPolicy, POLICY_DEFAULTS, type DispatchPolicy } from "../../convex/lib/dispatch/policy";
import sample from "../fixtures/residentialScreens.json";

type Args = { settings: { offerWindowMinutes: number; travelBufferMinutes: number }; policy: Partial<DispatchPolicy> };
type Win = Window & { __answers?: Record<string, unknown>; __afterCall?: Record<string, unknown> };
const [screen, role = "owner"] = window.location.hash.slice(1).split("/");
const COMPANY = { companyId: "c" as never, name: "Brightside Cleaning Co.", timezone: "America/Chicago", role: role as "owner" };
const on = screen === "playbook-on";
const view = on ? sample.on.view : sample.off.view;
const base = (on ? sample.on.preview : sample.off.preview) as Record<string, unknown>;
const cache = new Map<string, unknown>();
const preview = (args: Args) => {
  const key = JSON.stringify([args.settings, args.policy]);
  if (!cache.has(key)) cache.set(key, work(args));
  return cache.get(key);
};
function work({ settings, policy }: Args) {
  try {
    if (settings.offerWindowMinutes < 15) throw { data: { message: "The time a cleaner has to answer must be a whole number from 15 to 2880." } };
    const rules = { settings, policy: { ...POLICY_DEFAULTS, ...checkedPolicy(undefined, policy) } };
    const start = Date.UTC(2027, 2, 3, 16, 0);
    return { ...base, examples: examples(start, rules, true), counts: { ...(base.counts as object), then: textCounts(start, rules, true) } };
  } catch (error) {
    return { ok: false, problem: (error as { data?: { message?: string } }).data?.message ?? String(error) };
  }
}
const visits = sample.visit as unknown as Record<string, unknown>;
const cleaner = sample.cleaner as unknown as Record<string, never>;
const [kind, which] = (screen ?? "").split(":");
(window as Win).__answers = {
  "dispatchPlaybook:view": { ...view, canEdit: role === "owner" },
  "dispatchPlaybook:preview": preview,
  "dispatchReadiness:upcoming": sample.readiness,
  "fieldOps:visit": visits[which ?? "missing"],
  "links:job": cleaner[which ?? "asked"],
};

function Visit({ data }: { data: { row: { jobId: string; startsAt: number } } }) {
  const [tab, setTab] = useState<Tab>("visit");
  return <VisitInspector jobId={data.row.jobId as never} day={null} now={useNow()} position={null} onDay={() => undefined} viewedDay={localDate(data.row.startsAt, COMPANY.timezone)} tab={tab} onTab={setTab} onClose={() => undefined} asking={null} />;
}

function Cleaner() {
  return (
    <VisitActionsProvider actions={useLinkActions("sample.token")}>
      <VisitView data={cleaner[which ?? "asked"]} view="job" />
    </VisitActionsProvider>
  );
}

const main = document.getElementById("root")!;
createRoot(main).render(
  <CompanyProvider company={COMPANY}>
    {kind === "cleaner" ? (
      <Cleaner />
    ) : kind === "drawer" ? (
      <main className="mx-auto max-w-[27rem] border-x border-border bg-card">
        <Visit data={visits[which ?? "missing"] as { row: { jobId: string; startsAt: number } }} />
      </main>
    ) : kind === "readiness" ? (
      <main className="mx-auto max-w-4xl p-4">
        <ReadinessPanel from={sample.now.planning} />
      </main>
    ) : (
      <main className="mx-auto max-w-6xl p-4 sm:p-6">
        <h1 className="mb-4 font-heading text-2xl text-strong">Visits at homes</h1>
        <ResidentialPlaybook />
      </main>
    )}
  </CompanyProvider>,
);
