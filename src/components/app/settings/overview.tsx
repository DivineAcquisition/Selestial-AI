"use client";

import { useQuery } from "convex/react";
import { useRouter } from "next/navigation";
import { useEffect, useId, useState } from "react";

import { canManage, useCompany } from "@/components/app/company";
import { Door, Headline } from "@/components/app/one-answer";
import { useBusinessDraft } from "@/components/app/settings/business-draft";
import { Guard } from "@/components/app/settings/guard";
import { sectionIcon } from "@/components/app/settings/marks";
import { navResults, SearchBox } from "@/components/app/settings/nav";
import { DensityOptions } from "@/components/density/preferences";
import { ArrowUpRight, Palette } from "@/components/icons";
import { MotionOptions } from "@/components/motion/preferences";
import { ThemeOptions } from "@/components/theme/preferences";
import { legacyTarget, menuSections, sectionById, sectionsFor, type SettingsRole } from "@/lib/app/settings";

import { api } from "../../../../convex/_generated/api";

/** What each card says when nothing there needs anyone: what is on the page, in a few words. */
const HOLDS: Readonly<Record<string, string>> = {
  business: "Hours, service area, legal details",
  people: "Who works here, and what they may do",
  import: "Bring your clients and work in",
  agents: "What needs your yes first",
  messaging: "Sender, texting, quiet hours",
  "connected-apps": "Google, Gmail and your other tools",
  "email-branding": "Your logo and colors on email",
  "company-messages": "Every email sent for you",
  developers: "API keys and webhooks",
  assistants: "Use Claude with your records",
  billing: "Plan, credits, invoices",
  security: "Password and signed-in devices",
  notifications: "What Selestial emails you",
  compliance: "Export, erase or delete",
};

// ── Setup status ─────────────────────────────────────────────────────────────────────────────────

export type SetupState = "ready" | "attention" | "incomplete" | "checking" | "none";
export type SetupRow = { section: string; state: SetupState; words: string };

type Operation = { key: string; state: "ready" | "blocked" | "attention"; label: string; blockers: { words: string; href?: string }[] };

const FLAG: Partial<Record<SetupState, string>> = { attention: "Fix", incomplete: "Finish" };

const firstWords = (ops: readonly Operation[]) => ops.flatMap((op) => op.blockers.map((blocker) => blocker.words))[0];

/**
 * Where each part of setup stands, in words, from the same checks the server runs. Free of hooks so it
 * is easy to check: `undefined` inputs are still loading, `null` means this role cannot see that fact.
 */
export function setupStatus(input: { role: SettingsRole; configured: boolean | undefined; operations: readonly Operation[] | undefined; appIssues: number | null | undefined }): SetupRow[] {
  const { role, configured, operations, appIssues } = input;
  const op = (key: string) => operations?.find((row) => row.key === key);
  const rows: SetupRow[] = [];

  const profileGaps = (operations ?? []).flatMap((row) => row.blockers).filter((blocker) => blocker.href?.startsWith("/app/settings/business"));
  rows.push(
    configured === undefined || operations === undefined
      ? { section: "business", state: "checking", words: "Checking your company details…" }
      : !configured
        ? { section: "business", state: "incomplete", words: "Add your service area and booking hours. Your name and time zone are already set." }
        : profileGaps.length > 0
          ? { section: "business", state: "attention", words: profileGaps[0].words }
          : { section: "business", state: "ready", words: "Your business and legal details are filled in." },
  );

  const sending = [op("sms"), op("email")].filter((row): row is Operation => row !== undefined);
  rows.push(
    operations === undefined
      ? { section: "messaging", state: "checking", words: "Checking email and texting…" }
      : sending.length === 0
        ? { section: "messaging", state: "none", words: "Email and texting haven't been checked yet." }
        : sending.every((row) => row.state === "ready")
          ? sending.length === 2
            ? { section: "messaging", state: "ready", words: "Your company can text and email." }
            : { section: "messaging", state: "ready", words: sending[0].key === "sms" ? "Your company can text. Email hasn't been checked yet." : "Your company can email. Texting hasn't been checked yet." }
        : { section: "messaging", state: sending.some((row) => row.state === "blocked") ? "incomplete" : "attention", words: firstWords(sending.filter((row) => row.state !== "ready")) ?? sending.find((row) => row.state !== "ready")!.label },
  );

  const agents = op("agents");
  rows.push(
    operations === undefined
      ? { section: "agents", state: "checking", words: "Checking your agents…" }
      : !agents
        ? { section: "agents", state: "none", words: "Your agents haven't been checked yet." }
        : agents.state === "ready"
          ? { section: "agents", state: "ready", words: "Your agents can work and send." }
        : { section: "agents", state: agents.state === "blocked" ? "incomplete" : "attention", words: firstWords([agents]) ?? agents.label },
  );

  rows.push(
    appIssues === undefined
      ? { section: "connected-apps", state: "checking", words: "Checking your connections…" }
      : appIssues === null
        ? { section: "connected-apps", state: "none", words: "The apps Selestial works with for you." }
        : appIssues > 0
          ? { section: "connected-apps", state: "attention", words: `${appIssues} connection${appIssues === 1 ? " needs" : "s need"} attention.` }
          : { section: "connected-apps", state: "ready", words: "No connection problems." },
  );

  const terms = op("agreements");
  if (role === "owner" && terms && terms.state !== "ready") rows.push({ section: "agreements", state: "attention", words: firstWords([terms]) ?? terms.label });
  return rows;
}

/** The cards a role sees: every page of the menu, and one from beneath another page only while it needs someone. */
export function settingsCards(role: SettingsRole, status: readonly SetupRow[]) {
  const stateOf = new Map(status.map((row) => [row.section, row]));
  const menu = menuSections(sectionsFor(role).filter((row) => !row.oldAddress));
  const beneath = status.filter((row) => FLAG[row.state] && !menu.some((section) => section.id === row.section)).flatMap((row) => sectionById(row.section) ?? []);
  const cards = [...beneath, ...menu].map((section) => {
    const row = stateOf.get(section.id);
    const flag = row ? (FLAG[row.state] ?? null) : null;
    return { id: section.id, label: section.label, path: section.path, flag, detail: flag && row ? row.words : (HOLDS[section.id] ?? section.purpose) };
  });
  // What needs someone leads; the rest keep the menu's order.
  return [...cards.filter((card) => card.flag), ...cards.filter((card) => !card.flag)];
}

function useSetupStatus(): SetupRow[] {
  const { companyId, role } = useCompany();
  const { configured, saved } = useBusinessDraft();
  const readiness = useQuery(api.compliance.readiness, { companyId });
  const issues = useQuery(api.operations.issues, canManage(role) ? { companyId } : "skip");
  return setupStatus({
    role,
    configured: saved === undefined ? undefined : configured,
    operations: readiness?.operations as Operation[] | undefined,
    appIssues: canManage(role) ? (issues === undefined ? undefined : issues.open.filter((card) => card.places.includes("integrations")).length) : null,
  });
}

/**
 * Settings used to be one long page with parts linked by a hash. A hash never reaches the server, so
 * the old links are carried to the page that holds that part now, here in the browser.
 */
function useLegacyHash() {
  const router = useRouter();
  useEffect(() => {
    const target = legacyTarget(window.location.hash);
    if (target) router.replace(target);
  }, [router]);
}

const GRID = "grid grid-cols-[minmax(0,1fr)] gap-3 @xl:grid-cols-2 @4xl:grid-cols-3";

function Cards() {
  const { role } = useCompany();
  const id = useId();
  const [query, setQuery] = useState("");
  const [look, setLook] = useState(false);
  const status = useSetupStatus();
  const cards = settingsCards(role, status);
  const waiting = cards.filter((card) => card.flag).length;
  // "Set up" is said only when every check came back ready: one that is loading or never ran is not an answer.
  const allReady = status.every((row) => row.state === "ready");
  const found = navResults(query, role);
  return (
    <>
      <Headline
        page="/app/settings"
        title={waiting ? `${waiting} ${waiting === 1 ? "thing needs" : "things need"} ${role === "owner" ? "you" : "attention"}.` : allReady ? "Everything is set up." : "What would you like to change?"}
        actions={<SearchBox id={`${id}-search`} value={query} onChange={setQuery} className="w-full min-w-56 sm:w-64" />}
      />
      {found.searching ? (
        found.sections.length + found.shortcuts.length ? (
          <nav aria-label="Settings found" className={GRID}>
            {found.sections.map((row) => (
              <Door key={row.id} icon={sectionIcon(row.id)} title={row.label} detail={row.purpose} href={row.path} />
            ))}
            {found.shortcuts.map((row) => (
              <Door key={row.id} icon={ArrowUpRight} title={row.label} detail={`${row.where}. ${row.purpose}`} href={row.href} />
            ))}
          </nav>
        ) : (
          <p role="status" className="text-sm text-muted-foreground">No settings match that. Try another word, like &ldquo;hours&rdquo; or &ldquo;invoices&rdquo;.</p>
        )
      ) : (
        <nav aria-label="Settings" className={GRID}>
          {cards.map((card) => (
            <Door key={card.id} icon={sectionIcon(card.id)} title={card.label} detail={card.detail} flag={card.flag} href={card.path} />
          ))}
          <Door icon={Palette} title="Look and motion" detail="Light or dark, spacing, movement" expanded={look} current={look} onPress={() => setLook(!look)} />
        </nav>
      )}
      {look && !found.searching ? (
        <section aria-label="Look and motion" className="mt-4 grid gap-4">
          <ThemeOptions />
          <MotionOptions />
          <DensityOptions />
        </section>
      ) : null}
    </>
  );
}

/**
 * Settings, as one card for each page. It is the menu, so the menu isn't beside it (./layout.tsx). A card says what its page holds, or
 * what is missing there when something needs a person. The search finds settings kept in other workspaces too.
 */
export function SettingsOverview() {
  useLegacyHash();
  return (
    <Guard>
      <Cards />
    </Guard>
  );
}
