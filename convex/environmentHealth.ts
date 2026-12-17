/**
 * Internal Administration › Environment health (docs/environments/00-overview.md): what this internal backend is,
 * and whether each part of it is simulated, off or live, read from this backend's own settings. It never shows a
 * setting's value, only whether it is set and what it decides. "Live" or "on" means configured to reach the
 * service, not that the service was tested: nothing here calls a provider.
 *
 * probe answers on every backend and never throws (the site asks it to decide whether to show the internal tools);
 * health exists only on the demo and the sandbox, for people whose role may see it.
 */
import { query } from "./_generated/server";
import { internalEnvQuery } from "./lib/builders";
import { deploymentName, environment } from "./lib/environment";
import { firewallInstalled, internalEnvironment, isLiveOrigin, modelChoice, simulatesBilling } from "./lib/presenter/identity";
import { internalGate } from "./lib/presenter/internalGate";
import { CAPABILITIES, hasCapability, ROLE_WORDS } from "./lib/presenter/roles";
import { liveAiSwitch } from "./lib/presenter/sandboxAi";
import { sandboxIntegrationStates } from "./lib/presenter/sandboxIntegrations";

/** Which internal backend this is, and who the signed-in person is on it. Off everywhere else; never throws. */
export const probe = query({
  args: {},
  handler: async (ctx) => {
    const current = internalEnvironment();
    if (current.kind === "off") return { kind: "off" as const };
    const identity = await ctx.auth.getUserIdentity();
    if (current.kind === "unsafe") return { kind: "unsafe" as const, signedIn: identity !== null };
    const gate = identity ? await internalGate(ctx.db, { email: identity.email?.trim().toLowerCase(), emailVerified: identity.emailVerified === true }) : null;
    if (!gate || gate.gate !== null || !gate.role) return { kind: current.kind, signedIn: identity !== null, member: false as const };
    const role = gate.role;
    return {
      kind: current.kind,
      signedIn: true,
      member: true as const,
      role,
      roleName: ROLE_WORDS[role].name,
      capabilities: CAPABILITIES.filter((capability) => hasCapability(role, capability)),
    };
  },
});

type Check = { key: string; label: string; state: "ok" | "simulated" | "off" | "live" | "attention"; detail: string };

const set = (name: string) => (process.env[name]?.trim().length ?? 0) > 0;

export const health = internalEnvQuery({
  args: {},
  capability: "health",
  handler: async (ctx) => {
    const kind = ctx.kind;
    const checks: Check[] = [];
    const name = deploymentName() ?? "unknown";
    checks.push({ key: "backend", label: "Backend", state: environment() === "production" ? "attention" : "ok", detail: `${kind === "demo" ? "Presenter demo" : "Sandbox"} on its own deployment (${name}). Production's data is not reachable from here.` });
    checks.push({ key: "firewall", label: "Outbound firewall", state: firewallInstalled() ? "ok" : "attention", detail: firewallInstalled() ? (kind === "demo" ? "Every outside request is refused." : "Outside services are refused unless their host is listed in SANDBOX_ALLOWED_HOSTS; model calls pass the live-AI switch and budget.") : "The firewall did not load in this runtime. Do not present or test until this is fixed." });
    const issuers = (process.env.CLERK_JWT_ISSUER_DOMAIN ?? "").split(",").map((value) => value.trim()).filter((value) => value && value !== "none");
    checks.push({ key: "signin", label: "Sign-in", state: issuers.length ? "ok" : "attention", detail: issuers.length ? `Clerk issuer: ${issuers.map((value) => value.replace(/^https:\/\//, "")).join(", ")}. It must be this environment's own Clerk application, not production's.` : "CLERK_JWT_ISSUER_DOMAIN is not set: nobody can sign in." });
    const origin = process.env.LINK_ORIGIN?.trim() ?? "";
    const expected = kind === "demo" ? "demo.selestial.io" : "sandbox.selestial.io";
    let originHost = "";
    try {
      originHost = origin ? new URL(origin).hostname : "";
    } catch {
      originHost = "";
    }
    const originOk = originHost === expected || originHost === "localhost" || (kind === "demo" ? origin !== "" && !isLiveOrigin(origin) : originHost.endsWith(".vercel.app"));
    checks.push({ key: "links", label: "Link pages", state: originOk ? "ok" : "attention", detail: originOk ? `Links in messages open ${originHost}.` : `LINK_ORIGIN should be https://${expected} (now: ${originHost || "not set"}).` });
    checks.push({ key: "link_secrets", label: "Link secrets", state: set("ACTION_LINK_SECRET") && set("PUBLIC_FORM_SECRET") ? "ok" : "attention", detail: set("ACTION_LINK_SECRET") && set("PUBLIC_FORM_SECRET") ? "Set, and generated for this environment (never copied from production)." : "ACTION_LINK_SECRET or PUBLIC_FORM_SECRET is not set." });

    const ai = modelChoice("SALES_MODEL") === "mock";
    checks.push({ key: "ai", label: "AI", state: ai ? "simulated" : "live", detail: ai ? "Prepared, scenario-specific responses. No model provider is called." : "Live models, within the sandbox's spending caps (Live AI)." });
    if (kind === "demo") {
      checks.push({ key: "texting", label: "Texts and email", state: "simulated", detail: "Written to the demo outbox. Nothing reaches a phone or a mailbox." });
    } else {
      const provider = process.env.MESSAGING_PROVIDER?.trim().toLowerCase() || "none";
      const recipients = (process.env.TEST_RECIPIENTS ?? "").split(",").filter((item) => item.trim()).length;
      checks.push({ key: "texting", label: "Texts and email", state: provider === "mock" || provider === "none" ? "simulated" : "attention", detail: `Texting provider: ${provider}. Sent only to the ${recipients} address${recipients === 1 ? "" : "es"} on TEST_RECIPIENTS, and only if the provider's host is turned on below.` });
    }
    checks.push({ key: "billing", label: "Billing", state: simulatesBilling() ? "simulated" : "live", detail: simulatesBilling() ? "Simulated: every company reads as the Expand plan with example credits. No card, plan or payment changes." : "Autumn's test environment (test key only; a live key is refused off production)." });
    checks.push({ key: "meta", label: "Meta conversions", state: "off", detail: "Nothing is recorded or sent from this environment." });

    const integrations = kind === "sandbox" ? sandboxIntegrationStates() : null;
    return {
      kind,
      deployment: name,
      checks,
      liveAi: kind === "sandbox" ? { switchOn: liveAiSwitch() } : null,
      integrations: integrations?.integrations ?? null,
      otherHosts: integrations?.otherHosts ?? [],
    };
  },
});
