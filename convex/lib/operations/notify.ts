/**
 * Who hears about an incident, and when (docs/operations/04-owner-recovery.md). Called each time an
 * incident opens, changes or resolves; it decides from the incident itself and remembers on it who was
 * told, so a check that runs every five minutes never tells anyone twice.
 *
 * The company's Owner and Managers, in the app, on one notice per problem that changes as it does (section 26):
 *  - when they must act (waiting for the owner);
 *  - when a serious interruption begins (high or critical, being handled by Selestial or a provider);
 *  - when Selestial's own retries ran out and its team took over;
 *  - when a problem they were told about is fixed (the same notice says so, unread again).
 * The Owner by email: once per problem, when they must act or when an interruption is critical; never for
 * a retry. Kinds that already send their own email (inbox reconnect, texting) are not emailed twice.
 *
 * Selestial staff: a queued alert, grouped into one message per person by the sender (alerts.ts), when an
 * incident is critical, needs staff at the severity an admin set (high by default; lib/operations/alertSettings.ts),
 * exhausts its automatic recovery, or a company asks. One that reopens within the cooldown is not alerted again.
 *
 * Notices to a company's people are free: they never use its messaging balance.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { keepNoticeInApp, noticeInApp } from "../activation/notices";
import { notifyMembers } from "../notify/route";
import { alertSettings } from "./alertSettings";
import { severityRank } from "./catalog";
import { NO_EMAIL_KINDS, OWN_EMAIL_KINDS, ownerCard } from "./owner";

type Notified = NonNullable<Doc<"incidents">["notified"]>;
type StaffReason = Doc<"staffAlerts">["reason"];

export async function queueStaffAlert(ctx: MutationCtx, incidentId: Id<"incidents">, reason: StaffReason, now: number) {
  await ctx.db.insert("staffAlerts", { incidentId, reason, at: now, sentAt: 0 });
}

/** After an incident was written. `before` is how it was, or null for a new one. */
export async function afterIncidentChange(ctx: MutationCtx, before: Doc<"incidents"> | null, incidentId: Id<"incidents">, now: number) {
  const incident = await ctx.db.get(incidentId);
  if (!incident) return;
  const notified: Notified = { ...(incident.notified ?? {}) };
  const opened = incident.openedAt ?? incident._creationTime;
  const key = (phase: string) => `incident:${incident._id}:${phase}:${opened}`;
  const serious = severityRank(incident.severity) <= severityRank("high");
  const wasAutomatic = before !== null && (before.state === "recovering" || before.state === "investigating");

  // ── Selestial staff ───────────────────────────────────────────────────────────────────────────
  if (incident.resolvedAt === 0 && !notified.staff) {
    const settings = await alertSettings(ctx);
    const alerting = severityRank(incident.severity) <= severityRank(settings.minSeverity);
    const reason: StaffReason | null =
      incident.severity === "critical" ? "critical" : wasAutomatic && incident.state === "needs_staff" ? "recovery_exhausted" : incident.state === "needs_staff" && alerting ? "needs_staff" : null;
    if (reason) {
      // Back within the cooldown of its last alert (a flapping check): staff were told already. Critical always goes.
      const last = await ctx.db
        .query("staffAlerts")
        .withIndex("by_incident_at", (q) => q.eq("incidentId", incident._id))
        .order("desc")
        .first();
      const cooling = reason !== "critical" && last !== null && now - last.at < settings.cooldownMinutes * 60_000;
      if (!cooling) await queueStaffAlert(ctx, incident._id, reason, now);
      notified.staff = now;
    }
  }

  // ── The company ───────────────────────────────────────────────────────────────────────────────
  const card = ownerCard(incident);
  if (incident.companyId && card) {
    const companyId = incident.companyId;
    const facts = { title: card.title, affected: card.affected, done: card.done, actionLabel: card.action.kind === "link" ? card.action.label : null, actionPath: card.action.kind === "link" ? card.action.href : "/app" };
    const email = async () => {
      if (notified.emailed || OWN_EMAIL_KINDS.has(incident.kind) || NO_EMAIL_KINDS.has(incident.kind)) return;
      await notifyMembers(ctx, { companyId, event: "service_attention", ref: incident._id, key: String(opened), facts, now });
      notified.emailed = now;
    };

    // One notice per problem (section 26): the same notice changes as the problem does, and says when it's fixed.
    // A problem first told under the older one-notice-per-step keys keeps getting its own notices for each step.
    const one = key("notice");
    const keep = async (input: { kind: "service_issue" | "service_recovered"; headline: string; summary: string; resurface?: boolean; onlyExisting?: boolean }, step: string) => {
      const kept = await keepNoticeInApp(ctx, { companyId, ...input, key: one });
      if (input.onlyExisting && kept.found + kept.made === 0) await noticeInApp(ctx, { companyId, kind: input.kind, headline: input.headline, summary: input.summary, key: key(step) });
    };

    if (incident.resolvedAt !== 0) {
      // Fixed: told only to those who heard about it, on the notice they already have, marked unread again.
      if (notified.action || notified.interruption || notified.escalated) {
        await keep({ kind: "service_recovered", headline: `Fixed: ${card.title.charAt(0).toLowerCase()}${card.title.slice(1)}`, summary: "Selestial checked that it's working again. Nothing needs doing.", resurface: true, onlyExisting: true }, "resolved");
      }
    } else {
      if (incident.state === "waiting_owner" && !notified.action) {
        // They must act now: an interruption notice they had already becomes this one, unread again.
        await keep({ kind: "service_issue", headline: card.title, summary: card.affected, resurface: true }, "action");
        notified.action = now;
        await email();
      } else if (serious && incident.state !== "waiting_owner" && !notified.interruption) {
        await keep({ kind: "service_issue", headline: card.title, summary: `${card.affected} ${card.done}` }, "interruption");
        notified.interruption = now;
        if (incident.severity === "critical") await email();
      }
      if (wasAutomatic && incident.state === "needs_staff" && !notified.escalated && (notified.interruption || notified.action)) {
        await keep({ kind: "service_issue", headline: card.title, summary: "Selestial's automatic retries didn't fix it, so its team has taken over.", onlyExisting: true }, "escalated");
        notified.escalated = now;
      }
    }
  }

  if (JSON.stringify(notified) !== JSON.stringify(incident.notified ?? {})) await ctx.db.patch(incident._id, { notified });
}
