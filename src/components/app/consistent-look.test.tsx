/**
 * One look for empty states and statuses (workstream 4). Every status badge the screens share is drawn by
 * StatusPill, so each state reads as an icon and words, never colour alone. Every empty state is the shared
 * EmptyState, with an optional icon that only decorates.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { EmptyState } from "@/components/app/agentic/empty";
import { StatusPill, VARIANT_TONE } from "@/components/app/agentic/status";
import { AccessBadge as AgreementAccess, LifecycleBadge, ReadinessBadge as AgreementReadiness, ToneBadge, WorkflowBadge } from "@/components/app/agreements/shared";
import { ReadinessBadge, RequirementBadge, REQUIREMENT_STATE_WORDS, StatusBadge } from "@/components/app/cleaners/bits";
import { RelationshipBadge } from "@/components/app/clients/bits";
import { Chip, StateBadge } from "@/components/app/finance/kit";
import { StatusPill as HelpStatus } from "@/components/app/help/parts";
import { AccessBadge as KnowledgeAccess, StateBadge as KnowledgeState } from "@/components/app/knowledge/shared";
import { CampaignStatePill } from "@/components/app/marketing/shared";
import { StageBadge as ProspectStage } from "@/components/app/prospector/shared";
import { StatusPill as CareStatus } from "@/components/app/screens/care/shared";
import { StagePill } from "@/components/app/screens/quality/shared";
import { StatusPill as RetentionStatus } from "@/components/app/screens/retention/shared";
import { STAGE_LOOK, StageBadge as SalesStage } from "@/components/app/screens/sales-agent/shared";
import { ChangeBadge } from "@/components/app/services/shared";
import { LIFECYCLE, WORKFLOW } from "@/lib/app/agreements";
import { RELATIONSHIP_LABELS } from "@/lib/app/clients";
import { STATE_LOOK } from "@/lib/app/finance";
import { CHANGE_STATE_WORDS } from "@/lib/app/services";

const html = (node: React.ReactNode) => renderToStaticMarkup(<>{node}</>);
const words = (markup: string) => markup.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();

/** A status reads as an icon (hidden from screen readers, so the words are what is announced) and words. */
function readsWithoutColour(markup: string, label: string) {
  expect(markup, label).toMatch(/<svg[^>]*aria-hidden="true"/);
  expect(words(markup), label).toContain(label);
}

describe("StatusPill", () => {
  it("draws every tone with an icon and the words, and a working state spins only without reduced motion", () => {
    for (const tone of ["neutral", "working", "info", "attention", "done", "failed"] as const) readsWithoutColour(html(<StatusPill tone={tone} label={`Tone ${tone}`} />), `Tone ${tone}`);
    expect(html(<StatusPill tone="working" label="Sending" />)).toContain("motion-reduce:animate-none");
  });

  it("keeps a meaning on hover and takes the larger size where a header needs it", () => {
    const markup = html(<StatusPill tone="info" label="Draft" title="Not sent to anyone yet" size="default" />);
    expect(markup).toContain('title="Not sent to anyone yet"');
    expect(markup).not.toBe(html(<StatusPill tone="info" label="Draft" title="Not sent to anyone yet" />));
  });

  it("maps every badge variant a record already uses to a tone", () => {
    expect(VARIANT_TONE).toEqual({ outline: "neutral", secondary: "neutral", info: "info", warning: "attention", success: "done", error: "failed" });
  });
});

describe("Every shared status badge is a StatusPill", () => {
  it("clients, cleaners and services", () => {
    for (const [key, label] of Object.entries(RELATIONSHIP_LABELS)) readsWithoutColour(html(<RelationshipBadge relationship={key as keyof typeof RELATIONSHIP_LABELS} />), label);
    for (const [status, label] of [["onboarding", "Onboarding"], ["ready", "Active"], ["paused", "Paused"], ["suspended", "Suspended"], ["ended", "Ended"]] as const) readsWithoutColour(html(<StatusBadge status={status} />), label);
    for (const [state, label] of [["ready", "Ready"], ["blocked", "Not ready"], ["onboarding", "Onboarding"], ["not_active", "Not taking work"]] as const) readsWithoutColour(html(<ReadinessBadge state={state} />), label);
    for (const [state, label] of Object.entries(REQUIREMENT_STATE_WORDS)) readsWithoutColour(html(<RequirementBadge state={state as keyof typeof REQUIREMENT_STATE_WORDS} />), label);
    for (const [state, look] of Object.entries(CHANGE_STATE_WORDS)) readsWithoutColour(html(<ChangeBadge state={state} />), look.label);
  });

  it("agreements and knowledge, with who can see a restricted record in words", () => {
    for (const [workflow, look] of Object.entries(WORKFLOW)) readsWithoutColour(html(<WorkflowBadge workflow={workflow} />), look.label);
    for (const [status, look] of Object.entries(LIFECYCLE)) if (status !== "none") readsWithoutColour(html(<LifecycleBadge status={status} />), look.label);
    readsWithoutColour(html(<AgreementReadiness readiness="specialist_review" />), words(html(<AgreementReadiness readiness="specialist_review" />)));
    readsWithoutColour(html(<AgreementAccess access="restricted" />), "Owner only");
    expect(html(<AgreementAccess access="company" />)).toBe("");
    readsWithoutColour(html(<KnowledgeState state={{ label: "Approved", tone: "success" }} />), "Approved");
    readsWithoutColour(html(<KnowledgeAccess access="managers" label="Owners and Managers can read this" />), "Owners & Managers");
    readsWithoutColour(html(<ToneBadge tone="error">Delivery failed</ToneBadge>), "Delivery failed");
  });

  it("revenue: invoice states and the smaller payment, expense and pay statuses", () => {
    for (const state of Object.keys(STATE_LOOK) as (keyof typeof STATE_LOOK)[]) readsWithoutColour(html(<StateBadge state={state} words={`State ${state}`} />), `State ${state}`);
    for (const tone of ["muted", "info", "warning", "danger", "success", "progress"] as const) readsWithoutColour(html(<Chip tone={tone}>{`Chip ${tone}`}</Chip>), `Chip ${tone}`);
  });

  it("the agents' own states: Sales, Quality, Retention, Care, Marketing, Prospector and Help", () => {
    for (const stage of Object.keys(STAGE_LOOK) as (keyof typeof STAGE_LOOK)[]) readsWithoutColour(html(<SalesStage stage={stage} words={`Stage ${stage}`} />), `Stage ${stage}`);
    for (const stage of ["needs_context", "investigating", "needs_decision", "action_underway", "verifying", "closed"] as const) readsWithoutColour(html(<StagePill stage={stage} words={`Case ${stage}`} />), `Case ${stage}`);
    for (const status of ["needs_attention", "needs_context", "action_underway", "waiting_on_customer", "monitoring", "closed"] as const) readsWithoutColour(html(<RetentionStatus status={status} words={`Retention ${status}`} />), `Retention ${status}`);
    for (const status of ["new", "in_progress", "waiting_customer", "waiting_team", "waiting_owner", "resolved", "closed_no_action"] as const) readsWithoutColour(html(<CareStatus status={status} words={`Care ${status}`} />), `Care ${status}`);
    for (const state of ["draft", "in_review", "approved", "launched", "ended", "archived"] as const) readsWithoutColour(html(<CampaignStatePill state={state} words={`Campaign ${state}`} />), `Campaign ${state}`);
    for (const stage of ["new", "contacted", "replied", "handed_off", "do_not_contact", "something_new"]) readsWithoutColour(html(<ProspectStage stage={stage} words={`Prospect ${stage}`} />), `Prospect ${stage}`);
    for (const status of ["received", "investigating", "waiting_on_you", "resolved"] as const) readsWithoutColour(html(<HelpStatus status={status} label={`Help ${status}`} />), `Help ${status}`);
  });
});

describe("EmptyState", () => {
  it("says what is empty in words, and an icon, when given, only decorates", () => {
    const markup = html(<EmptyState icon={() => <svg aria-hidden="true" />} title="No invoices yet" detail="Create one from a completed visit." />);
    expect(words(markup)).toBe("No invoices yet Create one from a completed visit.");
    expect(markup).toContain('aria-hidden="true"');
    expect(html(<EmptyState title="Nothing here" />)).not.toContain("<svg");
  });

  it("is the only empty-state component left in the company app", () => {
    const root = path.resolve(__dirname);
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const file = path.join(dir, name);
        if (statSync(file).isDirectory()) walk(file);
        else if (/\.tsx$/.test(name) && !/\.test\.tsx$/.test(name) && !file.includes(`${path.sep}agentic${path.sep}`)) {
          if (/function (Empty|EmptyState)\(/.test(readFileSync(file, "utf8"))) offenders.push(path.relative(root, file));
        }
      }
    };
    walk(root);
    expect(offenders).toEqual([]);
  });
});
