/**
 * The readiness check (docs/presenter/03-presenter-guide.md): before a call or a recording, whether this backend,
 * the presenter's access and the current demo run are fit to present, each with what to do when one is not.
 * Read-only. It never shows a secret's value, only whether one is set.
 */
import type { Doc } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { autumnConfig } from "../billing/autumn";
import { emailProvider } from "../messaging/email";
import { messagingProvider } from "../messaging/provider";
import { linkOrigin } from "../dispatch/links";
import { CLEANERS, CLIENTS, SEED_VERSION, SERVICES } from "./dataset";
import { DEMO_HOST, firewallInstalled, isLiveOrigin, modelChoice, presenterEmails, presenterEnvironment } from "./identity";
import { SCENARIO_LIST } from "./scenarios";
import { ROLE_WORDS, type InternalRole } from "./roles";
import { SCENARIOS } from "./schema";

export type Check = { key: string; label: string; ok: boolean; detail: string; fix: string | null };


export async function readinessChecks(ctx: QueryCtx, input: { presenter: { email: string; emailVerified: boolean; role?: InternalRole }; run: Doc<"presenterRuns"> | null }): Promise<{ ready: boolean; checks: Check[]; checkedAt: number }> {
  const checks: Check[] = [];
  const add = (key: string, label: string, ok: boolean, detail: string, fix: string | null = null) => checks.push({ key, label, ok, detail, fix: ok ? null : fix });

  // 1. This backend is the demo's own.
  const environment = presenterEnvironment();
  add("backend", "Isolated demo backend", environment.state === "demo", environment.state === "demo" ? `This is ${environment.deployment}, the presenter demo's own backend. It is not production and not the shared work-in-progress backend.` : environment.state === "unsafe" ? environment.reason : "This backend is not the presenter demo.", "Set PRESENTER_DEMO=on and DEMO_DEPLOYMENT to this deployment's own name, on the demo deployment only (docs/presenter/04-hosting.md).");

  // 2. Who may present: bootstrap Founders (DEMO_PRESENTERS) and the Demo Access list.
  const founders = presenterEmails();
  const people = (await ctx.db.query("internalAccess").take(500)).filter((row) => row.status === "active" || row.status === "invited").length;
  const role = input.presenter.role ? ROLE_WORDS[input.presenter.role].name : null;
  add("presenter", "Your access", input.presenter.emailVerified && role !== null, `Signed in as ${input.presenter.email}, a confirmed address, as ${role ?? "nobody"}. ${founders.length} bootstrap Founder${founders.length === 1 ? "" : "s"} and ${people} invited ${people === 1 ? "person" : "people"} may use this demo; everyone else is refused by every function.`, "Ask a Founder to invite you in Demo Access, and confirm your email in the sign-in service.");

  // 3. The run and its records.
  const run = input.run;
  const ready = run?.status === "ready" && run.companyId !== undefined;
  add("run", "Demo company built", ready, ready ? `Juniper Cleaning Co. was built ${new Date(run!.readyAt ?? run!.createdAt).toISOString().replace("T", " ").slice(0, 16)} UTC.` : run?.status === "seeding" ? "A reset is still building the company." : run?.status === "failed" ? `The last reset failed: ${run.problem ?? "unknown problem"}` : "No demo company yet.", "Press Reset demo and wait for it to finish.");
  add("seed", "Dataset version", !!run && run.seedVersion === SEED_VERSION, run ? `Built from ${run.seedVersion}; the current dataset is ${SEED_VERSION}.` : `The current dataset is ${SEED_VERSION}.`, "Reset the demo to rebuild it from the current dataset.");
  if (ready) {
    const companyId = run!.companyId!;
    const company = await ctx.db.get(companyId);
    const [clients, cleaners] = await Promise.all([
      ctx.db
        .query("customers")
        .withIndex("by_company_status", (q) => q.eq("companyId", companyId))
        .collect(),
      ctx.db
        .query("cleaners")
        .withIndex("by_company_status", (q) => q.eq("companyId", companyId))
        .collect(),
    ]);
    const demoClients = clients.filter((row) => CLIENTS.some((seed) => seed.name === row.name)).length;
    const demoCleaners = cleaners.filter((row) => CLEANERS.some((seed) => seed.name === row.name)).length;
    const consistent = demoClients === CLIENTS.length && demoCleaners === CLEANERS.length && (run!.counts?.services ?? 0) === SERVICES.length && !!company && company.closingAt === undefined;
    add("consistency", "Records consistent", consistent, `${demoClients} of ${CLIENTS.length} clients, ${demoCleaners} of ${CLEANERS.length} cleaners, ${run!.counts?.services ?? 0} of ${SERVICES.length} services, ${run!.counts?.visits ?? 0} visits, ${run!.counts?.invoices ?? 0} invoices.`, "Reset the demo: something was changed or removed since it was built.");
    const fresh = Date.now() - run!.anchorDay < 36 * 3_600_000;
    add("timeline", "Timeline current", fresh, fresh ? "Today in the demo is today: upcoming visits, history and due dates line up with the clock." : "The demo was built on an earlier day, so its \"today\" has slipped.", "Reset the demo so its timeline starts today.");
  }

  // 4. Scenarios.
  const missing = SCENARIOS.filter((id) => !SCENARIO_LIST.some((row) => row.id === id));
  add("scenarios", "Scenario controls", missing.length === 0, missing.length ? `Available: ${SCENARIO_LIST.map((row) => row.title.split(":")[0]).join(", ")}. Not available yet: ${missing.join(", ")}.` : `All ${SCENARIOS.length} scenarios can be started, advanced and restarted.`, "These scenarios are not built in this release; present the available ones.");

  // 5. Outside services are simulations.
  const texting = messagingProvider()?.name;
  const email = emailProvider()?.name;
  const billing = autumnConfig();
  const models = ["SALES_MODEL", "CARE_MODEL", "RECRUITER_MODEL", "DISPATCH_MODEL", "MARKETING_MODEL", "QUALITY_MODEL", "RETENTION_MODEL", "CHAT_MODEL"].every((name) => modelChoice(name) === "mock");
  const firewall = firewallInstalled();
  const simulated = texting === "presenter-demo" && email === "presenter-demo" && billing?.secretKey === "am_sk_test_presenter_demo" && models && firewall;
  add("providers", "Simulated services", simulated, simulated ? "Texts and emails go to the demo outbox, billing answers from the demo's own example plan, agents use prepared responses, and every outside request is refused before it leaves." : `Texting: ${texting ?? "none"}. Email: ${email ?? "none"}. Billing: ${billing ? "simulated" : "none"}. Prepared responses: ${models ? "yes" : "no"}. Network firewall: ${firewall ? "on" : "off"}.`, "This backend's demo settings are not in force. Check PRESENTER_DEMO and DEMO_DEPLOYMENT.");

  // 6. Links the demo texts open demo pages only.
  const origin = linkOrigin();
  const linksOk = origin !== null && !isLiveOrigin(origin);
  add("links", "Demo-only link address", linksOk, origin ? `Links in simulated texts open ${origin}.` : "No link address is set, so messages with links are held.", `Set LINK_ORIGIN on the demo backend to the demo's own address (https://${DEMO_HOST}, or http://localhost:3000 locally). Never a live selestial.io address.`);
  const secret = (process.env.ACTION_LINK_SECRET ?? "").length >= 32;
  add("linkSecret", "Link signing secret", secret, secret ? "Set (its value is never shown)." : "ACTION_LINK_SECRET is missing or shorter than 32 characters, so no link can be made.", "Set ACTION_LINK_SECRET on the demo backend to a new random value used nowhere else.");

  const formSecret = (process.env.PUBLIC_FORM_SECRET ?? "").length >= 16;
  add("formSecret", "Application form secret", formSecret, formSecret ? "Set (its value is never shown)." : "PUBLIC_FORM_SECRET is missing, so the public application page (Recruiter scenario) cannot open.", "Set PUBLIC_FORM_SECRET on the demo backend to a new random value used nowhere else.");

  // 7. Nothing left over from earlier runs.
  // Only closed runs still being emptied: emptied ones are kept and would otherwise be read on every check.
  const pending = await ctx.db
    .query("presenterRuns")
    .withIndex("by_status_purged", (q) => q.eq("status", "retired").eq("purgedAt", undefined))
    .take(100);
  add("leftovers", "Earlier runs cleaned up", pending.length === 0, pending.length ? `${pending.length} earlier run${pending.length === 1 ? " is" : "s are"} closed and still being emptied. Closed runs cannot act, and their scheduled work is cancelled.` : "No earlier run is left; nothing scheduled for one can reach the current run.", "Wait a minute: cleanup runs on its own. Closed runs can't touch the current one meanwhile.");

  return { ready: checks.every((row) => row.ok || row.key === "leftovers"), checks, checkedAt: Date.now() };
}
