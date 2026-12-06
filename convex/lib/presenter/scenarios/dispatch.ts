/**
 * Dispatch: a cleaner cancels the evening before, and Dispatch finds cover (docs/presenter/02-scenarios.md).
 * A fresh visit for tomorrow is made through the product, Dispatch offers it, the cleaner accepts from her
 * texted link, then says through the same link that she cannot come. Dispatch opens coverage and texts a backup
 * offer to another eligible cleaner, who accepts from her own link. Every answer goes through the link page a
 * cleaner would tap (api.links.*), with the token the simulated text carried.
 */
import { api, internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import type { Kit, Scenario } from "../kit";

/** Dispatch may offer, re-offer and cover without asking: what Juniper's Owner allowed. */
const DISPATCH_ACTIONS = ["dispatch.request_acceptance", "dispatch.send_replacement_offer", "dispatch.run_backup_coverage", "dispatch.send_reminder"] as const;

async function crew(kit: Kit) {
  return kit.ctx.runQuery(internal.presenter.jobCrew, { companyId: kit.companyId, jobId: kit.refs.jobId as Id<"jobs"> });
}

/** The newest offer link texted to the cleaner holding an open offer of this kind on the visit. */
async function acceptOpenOffer(kit: Kit, kind: "initial" | "backup"): Promise<string> {
  const offered = (await crew(kit)).filter((row) => row.status === "offered" && (row.offerKind ?? "initial") === kind);
  for (const row of offered) {
    if (!row.phone) continue;
    const token = await kit.linkToken(row.phone, "/c/offer/");
    if (!token) continue;
    const answer = await kit.ctx.runMutation(api.links.acceptOffer, { token });
    if (answer.jobToken) kit.remember(kind === "initial" ? "jobToken" : "backupJobToken", answer.jobToken);
    kit.remember(kind === "initial" ? "firstCleaner" : "backupCleaner", row.name);
    return `${row.name} tapped Accept in the offer text (simulated). The visit is hers.`;
  }
  throw new Error("No offer text has gone out yet. Wait a moment, then advance again.");
}

export const dispatchScenario: Scenario = {
  id: "dispatch",
  title: "Dispatch: a cleaner cancels, cover is found",
  summary: "Tomorrow's cleaner drops out the evening before; Dispatch offers the visit to an eligible backup, who accepts.",
  agents: ["Dispatch"],
  setup: async (kit) => {
    for (const action of DISPATCH_ACTIONS) await kit.ctx.runMutation(api.permissions.set, { companyId: kit.companyId, action, level: "execute" });
    // Tomorrow afternoon, or Monday when tomorrow is Sunday (Juniper does homes Monday to Saturday).
    const sunday = new Date(kit.at(1, 12 * 60)).getUTCDay() === 0;
    const day = sunday ? 2 : 1;
    const { customerId, propertyId } = await kit.customer("Olivia Hart");
    const jobId = await kit.ctx.runMutation(api.jobs.create, {
      companyId: kit.companyId,
      customerId,
      propertyId,
      serviceType: "Deep clean",
      scope: "2 bed, 2 bath deep clean before a family visit",
      requiredSkills: ["deep_clean"],
      priceCents: 29500,
      startsAt: kit.at(day, 13 * 60),
      endsAt: kit.at(day, 17 * 60),
    });
    kit.remember("jobId", jobId);
    return "Made a deep clean for Olivia Hart tomorrow at 1:00 PM. Dispatch is choosing who to offer it to.";
  },
  steps: [
    {
      key: "offered",
      title: "Dispatch offers the visit to the best-fit cleaner",
      who: "agent",
      explain: "Dispatch picks an eligible cleaner (skills, area, hours, no clash) and texts her an offer.",
      open: (refs) => (refs.jobId ? `/app/jobs/${refs.jobId}` : null),
      done: async (kit) => (await crew(kit)).some((row) => row.status === "offered" || row.status === "accepted"),
    },
    {
      key: "accepted",
      title: "The cleaner accepts from her text",
      who: "external",
      explain: "Simulates the cleaner tapping Accept on the offer link in her text.",
      run: (kit) => acceptOpenOffer(kit, "initial"),
    },
    {
      key: "dropped",
      title: "The evening before, she can't make it",
      who: "external",
      explain: "Simulates the cleaner telling Juniper through her job link that her car broke down.",
      run: async (kit) => {
        if (!kit.refs.jobToken) throw new Error("The cleaner has not accepted yet.");
        await kit.ctx.runMutation(api.links.cannotAttendJob, { token: kit.refs.jobToken, reason: "My car broke down and the shop can't look at it until Thursday. I'm so sorry." });
        return `${kit.refs.firstCleaner ?? "The cleaner"} said through her job link that she cannot attend (simulated). Her link stops working.`;
      },
    },
    {
      key: "cover",
      title: "Dispatch opens coverage and texts a backup offer",
      who: "agent",
      explain: "Dispatch records why the place opened and offers the visit to the next eligible cleaner with a short answer window.",
      open: () => "/app/dispatch",
      done: async (kit) => (await crew(kit)).some((row) => row.offerKind === "backup"),
    },
    {
      key: "covered",
      title: "The backup cleaner accepts",
      who: "external",
      explain: "Simulates the backup cleaner tapping Accept on her cover offer.",
      run: (kit) => acceptOpenOffer(kit, "backup"),
    },
    {
      key: "staffed",
      title: "The visit is fully staffed again",
      who: "agent",
      explain: "The client keeps their time; the coverage request shows as filled, with the reason kept.",
      open: (refs) => (refs.jobId ? `/app/jobs/${refs.jobId}` : null),
      done: async (kit) => (await crew(kit)).some((row) => row.status === "accepted" && row.offerKind === "backup"),
    },
  ],
};
