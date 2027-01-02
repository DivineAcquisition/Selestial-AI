/**
 * The pay checks' page: the real Finance screen on its Team Pay section, or a contractor's own page, mounted over the answers
 * convex/teamPayScreens.test.ts and convex/teamPayConnectScreens.test.ts wrote through the real backend, with "convex/react"
 * and "next/*" replaced by the interaction harness's stand-ins (tests/interaction/mocks). Every change is recorded, never sent.
 */
import { createRoot } from "react-dom/client";

import { CompanyProvider } from "@/components/app/company";
import { FinanceScreen } from "@/components/app/finance/finance-screen";
import { PortalPage } from "@/components/cleaner/portal-page";

type By = Record<string, unknown>;
type Answers = By & { previews: By; overviews: By; earnings: By; people: By; payments: By; texts: By; reviews?: { ok: unknown; empty: unknown } };
type HarnessWindow = Window & { __sets?: Record<string, Answers>; __answers?: By; __asked?: Record<string, unknown[]> };
const w = window as HarnessWindow;
const asked = new URLSearchParams(location.search);
const chosen = w.__sets![asked.get("answers") ?? "ready"];

// Autopay's review answers as the backend did for these choices: complete, or with nobody and no limit chosen. The same
// choices give the same answer object, as a real query does.
const reviews = new Map<string, unknown>();
function reviewFor(args: { contractors: { capCents: number }[]; runLimitCents: number }) {
  const key = JSON.stringify(args);
  const complete = args.contractors.length > 0 && args.contractors.every((c) => c.capCents > 0) && args.runLimitCents > 0;
  if (!reviews.has(key)) reviews.set(key, { ...((complete ? chosen.reviews!.ok : chosen.reviews!.empty) as object), bindsTo: key });
  return reviews.get(key);
}

// What a review was last asked for, so a check can read who is in it. The recorded answers don't change with who is chosen.
function note(name: string, args: unknown) {
  ((w.__asked ??= {})[name] ??= []).push(args);
}

// The server answers for the days it was asked about. The same days give the same object, as a real query does.
const views = new Map<string, unknown>();
function viewFor({ from, to }: { from: string; to: string }) {
  const key = `${from} ${to}`;
  if (!views.has(key)) views.set(key, { ...(chosen["payRelease:view"] as object), period: { from, to } });
  return views.get(key);
}

w.__answers = {
  // Bank transfers over Stripe Connect are open only to the companies in the connect sets.
  "connectPay:setup": { open: false, words: { words: "", next: "" } },
  ...chosen,
  "payRelease:view": viewFor,
  // A review answers for what was asked: now, a scheduled time, or paying them yourself.
  "payRelease:preview": (args: { route: string; scheduledLocal?: unknown }) => (note("payRelease:preview", args), args.route !== "live_provider" && args.route !== "connect" ? chosen.previews.outside : args.scheduledLocal ? chosen.previews.later : chosen.previews.now),
  "payAutopay:review": reviewFor,
  "teamPay:overview": (args: { filter: string }) => chosen.overviews[args.filter],
  "teamPay:earning": (args: { earningId: string }) => chosen.earnings[args.earningId],
  "teamPay:cleaner": (args: { cleanerId: string }) => chosen.people[args.cleanerId] ?? null,
  "teamPay:paymentPreview": (args: { cleanerId: string }) => chosen.payments[args.cleanerId],
  "payTexts:preview": (args: { about: { kind: string; cleanerId?: string; paymentId?: string }; channel: string }) => chosen.texts[`${args.about.kind}:${args.about.cleanerId ?? args.about.paymentId}:${args.channel}`],
  "members:list": [{ id: "m1", name: "Owner", role: "owner", status: "active" }],
};

// Selestial Support may not open how the company's money moves: the server refuses, so these pages must not ask.
const support = asked.has("support") ? (true as const) : undefined;
if (support) for (const name of ["payAch:setup", "payAutopay:panel", "connectPay:setup"]) delete w.__answers[name];

createRoot(document.getElementById("root")!).render(
  asked.has("portal") ? (
    <PortalPage token="t" />
  ) : (
    <CompanyProvider company={{ companyId: "c" as never, name: "Harbor Clean Co.", timezone: "America/Chicago", role: "owner", support }}>
      <FinanceScreen />
    </CompanyProvider>
  ),
);
