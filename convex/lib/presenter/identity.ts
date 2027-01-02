/**
 * The presenter demo (docs/presenter/00-architecture.md): which backend may act as the private, presenter-only
 * demo workspace, and what that changes. Decided on the backend, from the deployment's own name, never from a
 * host name or a public setting the browser can see.
 *
 * A backend is the presenter demo only when BOTH of its settings agree with what it is:
 *   PRESENTER_DEMO=on                 says it is meant to be the demo;
 *   DEMO_DEPLOYMENT=<its own name>    names the one deployment it may be (from CONVEX_CLOUD_URL), so a copied
 *                                     setting on any other backend does not match.
 * Neither set: the demo is off and nothing changes (production, the test backend, a developer's own).
 * Set, but missing, inconsistent, or on the shared work-in-progress backend: "unsafe". An unsafe backend
 * answers nobody and sends nothing until its settings are fixed (see presenterGate and blocksExternal).
 * On production the settings are ignored: production keeps working exactly as it does, and presenter
 * functions stay closed there.
 */
import { deploymentName, environment } from "../environment";
import { bills, isAuthorized, liveAiSwitch, modelHostOf, NOT_AUTHORIZED, sandboxModelFetch } from "./sandboxAi";
import { SANDBOX_NO_NETWORK, sandboxMayReach } from "./sandboxIntegrations";

type Env = Record<string, string | undefined>;

/**
 * Deployments that may never be the presenter demo, whatever their settings say: the shared development
 * backend (docs/foundation/06-deployments.md), which is the sandbox (docs/environments/02-sandbox.md). The demo
 * sends nothing and needs a deployment of its own. Production is refused by name, separately.
 */
export const SHARED_WORK_DEPLOYMENTS: readonly string[] = ["terrific-avocet-835"];

export type PresenterEnvironment =
  /** Not the demo. `ignored` says why demo settings found here had no effect. */
  | { state: "off"; ignored?: string }
  | { state: "demo"; deployment: string }
  | { state: "unsafe"; reason: string };

const LOCAL = /^http:\/\/(127\.0\.0\.1|localhost):\d+\/?$/;

export function presenterEnvironment(env: Env = process.env): PresenterEnvironment {
  const flag = env.PRESENTER_DEMO?.trim().toLowerCase() ?? "";
  const named = env.DEMO_DEPLOYMENT?.trim().toLowerCase() ?? "";
  if (!flag && !named) return { state: "off" };
  // Production is never the demo. Its people and messages keep working; only the presenter tools stay shut.
  if (environment(env) === "production") return { state: "off", ignored: "This is the production backend: demo settings are ignored here and the presenter tools are closed." };
  // One backend is the demo or the sandbox, never both: the demo sends nothing, the sandbox may call real test providers.
  if (env.SANDBOX?.trim() || env.SANDBOX_DEPLOYMENT?.trim()) return { state: "unsafe", reason: "Both demo and sandbox settings are set. A backend is one or the other; remove the settings of the one it is not." };
  if (flag !== "on") return { state: "unsafe", reason: flag ? `PRESENTER_DEMO is "${flag}"; the only value it takes is "on".` : "DEMO_DEPLOYMENT is set but PRESENTER_DEMO is not, so it is not clear this backend is meant to be the demo." };
  if (!named) return { state: "unsafe", reason: "PRESENTER_DEMO is on but DEMO_DEPLOYMENT does not name this deployment." };
  const actual = deploymentName(env);
  if (actual === null) return { state: "unsafe", reason: "This backend does not know its own deployment name (CONVEX_CLOUD_URL is not set)." };
  const name = actual.toLowerCase();
  if (SHARED_WORK_DEPLOYMENTS.includes(name)) return { state: "unsafe", reason: `${name} is the shared work-in-progress backend. The demo needs its own deployment.` };
  // A local backend (npx convex dev --local) has no name, only its loopback address.
  if (LOCAL.test(actual)) return named === "local" ? { state: "demo", deployment: "local" } : { state: "unsafe", reason: `This is a local backend; DEMO_DEPLOYMENT must be "local", not "${named}".` };
  if (named !== name) return { state: "unsafe", reason: `DEMO_DEPLOYMENT names ${named}, but this deployment is ${name}.` };
  return { state: "demo", deployment: name };
}

// ── The sandbox (docs/environments/02-sandbox.md) ───────────────────────────────────────────────

/**
 * The internal sandbox: a backend of its own where Selestial's own people test unreleased work, with real test-mode
 * providers and a capped live model. Decided like the demo, from the deployment's own name:
 *   SANDBOX=on                          says it is meant to be the sandbox;
 *   SANDBOX_DEPLOYMENT=<its own name>   names the one deployment it may be.
 * Off: neither is set. Production ignores them. Unsafe: set but inconsistent, or demo settings too. The shared
 * development backend (terrific-avocet-835) is the sandbox, so every session's work is tested there. An unsafe sandbox answers nobody and reaches no outside service.
 * Everything that holds for a backend that is not production holds here too (lib/environment.ts): texts and email
 * only to TEST_RECIPIENTS, no Google writes, no live Stripe or Autumn key.
 */
export type SandboxEnvironment = { state: "off"; ignored?: string } | { state: "sandbox"; deployment: string } | { state: "unsafe"; reason: string };

export function sandboxEnvironment(env: Env = process.env): SandboxEnvironment {
  const flag = env.SANDBOX?.trim().toLowerCase() ?? "";
  const named = env.SANDBOX_DEPLOYMENT?.trim().toLowerCase() ?? "";
  if (!flag && !named) return { state: "off" };
  if (environment(env) === "production") return { state: "off", ignored: "This is the production backend: sandbox settings are ignored here." };
  if (env.PRESENTER_DEMO?.trim() || env.DEMO_DEPLOYMENT?.trim()) return { state: "unsafe", reason: "Both sandbox and demo settings are set. A backend is one or the other; remove the settings of the one it is not." };
  if (flag !== "on") return { state: "unsafe", reason: flag ? `SANDBOX is "${flag}"; the only value it takes is "on".` : "SANDBOX_DEPLOYMENT is set but SANDBOX is not." };
  if (!named) return { state: "unsafe", reason: "SANDBOX is on but SANDBOX_DEPLOYMENT does not name this deployment." };
  const actual = deploymentName(env);
  if (actual === null) return { state: "unsafe", reason: "This backend does not know its own deployment name (CONVEX_CLOUD_URL is not set)." };
  const name = actual.toLowerCase();
  if (LOCAL.test(actual)) return named === "local" ? { state: "sandbox", deployment: "local" } : { state: "unsafe", reason: `This is a local backend; SANDBOX_DEPLOYMENT must be "local", not "${named}".` };
  if (named !== name) return { state: "unsafe", reason: `SANDBOX_DEPLOYMENT names ${named}, but this deployment is ${name}.` };
  return { state: "sandbox", deployment: name };
}

/** Which internal environment this backend is: neither (production, the test backend), the demo, the sandbox, or unsafe. */
export type InternalEnvironment = { kind: "off" } | { kind: "demo"; deployment: string } | { kind: "sandbox"; deployment: string } | { kind: "unsafe"; reason: string };

export function internalEnvironment(env: Env = process.env): InternalEnvironment {
  const demo = presenterEnvironment(env);
  if (demo.state === "unsafe") return { kind: "unsafe", reason: demo.reason };
  const sandbox = sandboxEnvironment(env);
  if (sandbox.state === "unsafe") return { kind: "unsafe", reason: sandbox.reason };
  if (demo.state === "demo") return { kind: "demo", deployment: demo.deployment };
  if (sandbox.state === "sandbox") return { kind: "sandbox", deployment: sandbox.deployment };
  return { kind: "off" };
}

/** The sandbox's bootstrap Founders: SANDBOX_FOUNDERS, comma-separated confirmed sign-in emails. */
export function sandboxFounderEmails(env: Env = process.env): string[] {
  return (env.SANDBOX_FOUNDERS ?? "")
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter((item) => item.includes("@"));
}

/** True only on a backend that is the sandbox, configured consistently. */
export function isSandbox(env: Env = process.env): boolean {
  return sandboxEnvironment(env).state === "sandbox";
}

/**
 * Billing answers from the stateless stand-in (demoAutumn.ts), never Autumn: always on the demo, and on the sandbox
 * until a Founder lists Autumn's host there (and then only with a test key, lib/billing/autumn.ts).
 */
export function simulatesBilling(env: Env = process.env): boolean {
  if (isPresenterDemo(env)) return true;
  return isSandbox(env) && !sandboxMayReach("https://api.useautumn.com/", env);
}

/**
 * Hunter, Prospector's source of contacts, answers with invented people on `.example` domains: always on the demo (prospectorDemo.ts), and on the
 * sandbox (prospectorSandbox.ts) until a Founder lists Hunter's host there.
 */
export function simulatesHunter(env: Env = process.env): boolean {
  return isPresenterDemo(env) || (isSandbox(env) && !sandboxMayReach("https://api.hunter.io/", env));
}

/** True only on a backend that is the presenter demo and nothing else. */
export function isPresenterDemo(env: Env = process.env): boolean {
  return presenterEnvironment(env).state === "demo";
}

/**
 * True when nothing may leave this backend for a real provider: the demo itself, and a backend whose demo
 * settings are inconsistent. Every provider door checks this before it reaches the network.
 */
export function blocksExternal(env: Env = process.env): boolean {
  // An inconsistent sandbox fails closed as an inconsistent demo does.
  return presenterEnvironment(env).state !== "off" || sandboxEnvironment(env).state === "unsafe";
}

export const DEMO_NOT_SENT = "Not sent: this is the presenter demo. Nothing leaves it for a real provider; see the demo outbox.";
export const DEMO_UNSAFE = "This demo backend is not configured safely, so it is closed. A presenter can see why on the readiness check.";

/** The presenters this backend lets in: DEMO_PRESENTERS, comma-separated emails. */
export function presenterEmails(env: Env = process.env): string[] {
  return (env.DEMO_PRESENTERS ?? "")
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter((item) => item.includes("@"));
}

/** Whether this signed-in person is an authorized presenter: a confirmed email on the list. */
export function isPresenter(identity: { email?: string; emailVerified?: boolean } | null, env: Env = process.env): boolean {
  if (!identity?.email || identity.emailVerified !== true) return false;
  return presenterEmails(env).includes(identity.email.trim().toLowerCase());
}

/**
 * Who a backend answers. Off: everyone, as always. Demo: authorized presenters only, every function, so a
 * stray sign-in on the demo's sign-in service reaches nothing. Unsafe: nobody.
 * Returns null when the person may go on, or the reason they may not.
 */
export function presenterGate(identity: { email?: string; emailVerified?: boolean } | null, env: Env = process.env): "closed" | "not_presenter" | null {
  const current = presenterEnvironment(env);
  if (current.state === "off") return null;
  if (current.state === "unsafe") return "closed";
  return isPresenter(identity, env) ? null : "not_presenter";
}

/** The demo's own address. Any other selestial.io address is the live product. */
export const DEMO_HOST = "demo.selestial.io";

/**
 * Whether an address is the live product (selestial.io or one of its hosts other than the demo's own). On the
 * presenter demo a link is never built on one, so a demo token can never open a live page.
 */
export function isLiveOrigin(origin: string): boolean {
  let host: string;
  try {
    host = new URL(origin).hostname.toLowerCase();
  } catch {
    return false;
  }
  if (host === DEMO_HOST) return false;
  return host === "selestial.io" || host.endsWith(".selestial.io");
}

// ── The network firewall ─────────────────────────────────────────────────────────────────────────

export const DEMO_NO_NETWORK = "Refused: the presenter demo never reaches an outside service. Outside services are simulated inside the demo.";

/**
 * On the presenter demo, and on a backend whose demo settings are unsafe, no code on this backend reaches the
 * network: every request through the global fetch is refused before it leaves. This is the last line, under the
 * provider doors that already route the demo to its simulations (messages to the demo outbox, billing to
 * demoAutumn.ts, models to prepared responses). It covers the paths with no door of their own: HighLevel,
 * Jobber, QuickBooks, Square, Stripe, Meta, developer webhooks, the Census geocoder, public pages and every model.
 * Installed once per runtime, by the first module that imports this one (convex/lib/environment.ts, access.ts
 * and builders.ts all do); convex/presenterFirewall.test.ts checks every function file reaches it.
 * Off the demo it passes every request to the fetch that was there before, unchanged.
 */
const FIREWALL = Symbol.for("selestial.presenter.firewall");
const UNGUARDED = Symbol.for("selestial.presenter.unguarded");
type Guarded = typeof fetch & { [FIREWALL]?: true; [UNGUARDED]?: typeof fetch };

let installed = false;
/**
 * Whether this backend's code wrapped the global fetch when it loaded. Queries read this rather than the global
 * itself: a query may not fetch, and its runtime may show it a different `fetch`.
 */
export function firewallInstalled(): boolean {
  return installed;
}

export function installFirewall(target: { fetch?: typeof fetch } = globalThis): void {
  const current = target.fetch as Guarded | undefined;
  if (current && target === globalThis) installed = true;
  if (!current || current[FIREWALL]) return;
  const guarded = ((input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    if (blocksExternal()) return Promise.reject(new Error(DEMO_NO_NETWORK));
    // On every backend: a request an AI provider bills for leaves only with the monthly ceiling's permission on it, so code
    // that goes around lib/aiBudget/paid.ts is stopped here instead of being paid for.
    if (bills(input, init) && !isAuthorized(init)) return Promise.reject(new Error(NOT_AUTHORIZED));
    // The sandbox: every model call passes its live-AI switch and budget first (lib/presenter/sandboxAi.ts).
    if (sandboxEnvironment().state === "sandbox") {
      if (modelHostOf(input)) return sandboxModelFetch(current, input, init);
      // Every other outside service is off on the sandbox until a Founder lists its host (sandboxIntegrations.ts).
      if (!sandboxMayReach(input)) return Promise.reject(new Error(SANDBOX_NO_NETWORK));
    }
    return current(input, init);
  }) as Guarded;
  guarded[FIREWALL] = true;
  guarded[UNGUARDED] = current;
  target.fetch = guarded;
}

/**
 * The fetch for passing a request on to the live backend (forwardIfMoved in lib/builders.ts), and for nothing
 * else. A backend that used to be live keeps forwarding its old addresses (MOVED_TO) while it is the sandbox, and
 * even while its settings are unsafe: that traffic is production's, and refusing it would cut production off from
 * old unsubscribe links and provider webhooks. Only the address movedTo() accepts (a Convex site address, never
 * this backend's own) is reached this way. The presenter demo forwards nothing: it gets the firewalled fetch.
 */
export function forwardingFetch(target: { fetch?: typeof fetch } = globalThis): typeof fetch {
  const current = target.fetch as Guarded;
  if (presenterEnvironment().state === "demo") return current;
  return current[UNGUARDED] ?? current;
}

/**
 * True inside the site's own Next.js server, which also loads this file (src/lib/app/server-backend.ts reads the
 * deployment lists in convex/lib/environment.ts). The firewall is the backend's: the site's requests (server actions
 * calling the backend, address lookups) are not its business, and the site can't tell production from the demo by
 * CONVEX_CLOUD_URL, so a demo setting copied onto a Vercel project by mistake would otherwise refuse all of them.
 *
 * This runs as the file loads. Where settings can't be read then (Convex evaluating the schema during a deploy
 * refuses any read of process.env), it is not the site's server: the firewall is installed, as it always was.
 */
export function inNextServer(env?: Record<string, string | undefined>): boolean {
  try {
    return Boolean((env ?? process.env).NEXT_RUNTIME);
  } catch {
    return false;
  }
}

if (!inNextServer()) installFirewall();

/**
 * Which model an agent uses, from its switch (SALES_MODEL, CARE_MODEL, ...). On the presenter demo every agent
 * answers with its prepared, rule-based responses ("mock"), whatever the switch says, so the same demonstration
 * always moves the same way and no model provider is ever called. Elsewhere the switch is read as it was.
 */
export function modelChoice(name: string): string | undefined {
  return preparedResponsesOnly() ? "mock" : process.env[name];
}

/**
 * Whether this backend answers only with prepared responses: the presenter demo (and an unsafe one), and the sandbox
 * until live AI is switched on there (docs/environments/04-live-ai.md). The agent runtime follows it too
 * (agents/runtime/providers/index.ts), so an objective's agent run on the demo never needs a model key.
 */
export function preparedResponsesOnly(): boolean {
  if (blocksExternal()) return true;
  return sandboxEnvironment().state === "sandbox" && !liveAiSwitch();
}
