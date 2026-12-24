/**
 * Readiness for each thing an agent does, not only for the agent: what it can do now, what waits for an approval, and
 * what waits for one named step, with who can take it. A Prospector with no data source still researches the businesses
 * a company imports, and this says both.
 *
 * Nothing is decided here: every status is `effective` (lib/controls/readiness.ts), the same check Agent Controls shows
 * and the send paths use, plus the few gates that live in a lane's own records.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { capabilityOf } from "../lib/controls/capabilities";
import { policyOf } from "../lib/controls/policy";
import { effective, factsFor, type Status } from "../lib/controls/readiness";
import { outreachGate } from "../lib/objectives/prospector";
import { ACTIONS } from "../lib/permissionCatalog";
import { hunterStatus } from "../lib/prospector/providers/hunter";
import type { Agent } from "../lib/statuses";

export type ActionReadiness = {
  action: string;
  label: string;
  status: Status;
  /** Why, in the owner's words. */
  words: string;
  /** The one step that opens it, and who can take it. Null when nothing needs doing, or nobody at the company can. */
  next: { label: string; href: string; role: "owner" | "manager" } | null;
  /** It works, with one named part missing ("Finding new businesses waits; imported lists work"). */
  partly: string | null;
  /** Whether it needs a connection or business detail at all, or only the agent itself. */
  needs: string[];
};

/** Doing what a person asks in chat, and changing settings when asked: always there, so never listed as an ability. */
const BY_REQUEST = /\.(app_action|configure)$/;
/** Pages a Manager may use to finish a step; every other fix (connecting, texting, billing, identity) is the Owner's. */
const MANAGER_PAGES = ["/app/services", "/app/pricing", "/app/settings/services"];

/** The gates kept in a lane's own records, on top of what `effective` reads. */
async function laneGate(ctx: QueryCtx, company: Doc<"companies">, action: string, now: number): Promise<{ stop?: { words: string; next: ActionReadiness["next"] }; partly?: string }> {
  if (action === "prospector.research_accounts" || action === "prospector.find_contacts") {
    const hunter = hunterStatus();
    if (hunter.state === "available") return {};
    return { partly: action === "prospector.research_accounts" ? "Finding new businesses waits for Selestial's data source. Businesses you import are researched now." : "Finding new addresses waits for Selestial's data source. Contacts you import are used now." };
  }
  if (action === "prospector.send_outreach") {
    const settings = await ctx.db
      .query("prospectorSettings")
      .withIndex("by_company", (q) => q.eq("companyId", company._id))
      .first();
    const why = outreachGate(settings, now);
    return why ? { stop: { words: why, next: { label: "Open Prospector", href: "/app/agents/prospector", role: "owner" } } } : {};
  }
  if (["marketing.activate_paid_campaign", "marketing.resume_paid_campaign", "marketing.adjust_budget"].includes(action)) {
    const allowed = await ctx.db
      .query("marketingAdAuthorizations")
      .withIndex("by_company_state", (q) => q.eq("companyId", company._id).eq("state", "active"))
      .take(20);
    return allowed.some((row) => row.terms.endsAt > now) ? {} : { stop: { words: "No ad budget is authorized. Approving a campaign or its creative never authorizes spending.", next: { label: "Open Marketing", href: "/app/agents/marketing", role: "owner" } } };
  }
  return {};
}

export async function actionReadiness(ctx: QueryCtx, company: Doc<"companies">, agent: Agent, now: number): Promise<ActionReadiness[]> {
  const facts = await factsFor(ctx, company, now);
  const policy = await policyOf(ctx, company);
  const out: ActionReadiness[] = [];
  for (const def of ACTIONS) {
    if (def.agent !== agent || BY_REQUEST.test(def.key) || !capabilityOf(def.key).implemented) continue;
    const snap = policy.permissions.find((row) => row.action === def.key);
    if (!snap) continue;
    const state = await effective(ctx, def, snap, facts);
    const row: ActionReadiness = {
      action: def.key,
      label: def.label,
      status: state.status,
      words: state.reason,
      next: state.next ? { ...state.next, role: MANAGER_PAGES.some((page) => state.next!.href.startsWith(page)) ? "manager" : "owner" } : null,
      partly: null,
      needs: capabilityOf(def.key).needs,
    };
    if (row.status === "ready" || row.status === "approval_required") {
      const gate = await laneGate(ctx, company, def.key, now);
      if (gate.stop) Object.assign(row, { status: "setup_required", words: gate.stop.words, next: gate.stop.next });
      else if (gate.partly) row.partly = gate.partly;
    }
    out.push(row);
  }
  return out;
}

export type CompanyId = Id<"companies">;
