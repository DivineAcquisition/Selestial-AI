/**
 * What scripts/build.mjs does for each kind of build, decided without running anything (tested in
 * scripts/build-plan.test.mjs). docs/foundation/10-delivery-pipeline.md.
 *
 * Type checks are the slowest part of a build (5.3 minutes of Next.js's, about 2 of Convex's, on December 14,
 * 2026). A build skips one only where the same commit's check is proved elsewhere:
 *
 *   production   The release gate must see CI's type checks pass on this exact commit before anything is pushed or
 *                published (scripts/next-build.mjs). So the build skips them when the gate's required checks
 *                cover them (scripts/release-gate.mjs `covers`), and never under RELEASE_GATE_BYPASS.
 *   preview      Deploys no backend and serves no customer; CI checks every pull request. Skipped unless
 *                SELESTIAL_PREVIEW_TYPECHECK=on.
 *   sandbox      The same: its own test backend (scripts/presenter-demo-build.mjs refuses the live one), no customer, and
 *                CI checks what is put there. On December 30, 2026 the check ran its build machine out of memory.
 *   CI / local   Left as the caller set it: CI's build job sets SELESTIAL_BUILD_TYPECHECK=skip because its own
 *                type-check job runs beside it; a plain local build checks types.
 *   demo, production without the key
 *                Nothing else checks these, so they always check types.
 */
import { covers, gateSettings } from "./release-gate.mjs";

/** @returns {{ kind: string, typecheck: "skip" | "run" | "inherit", convexTypecheck?: "disable" | "enable", why: string }} */
export function buildPlan(env) {
  const demo = (env.NEXT_PUBLIC_PRESENTER_DEMO ?? "").trim().toLowerCase() === "on";
  const sandbox = (env.NEXT_PUBLIC_SANDBOX ?? "").trim().toLowerCase() === "on";
  const production = env.VERCEL_ENV === "production";
  const key = env.CONVEX_DEPLOY_KEY?.trim();
  if (demo) return { kind: "demo", typecheck: "run", why: "a presenter demo build has no release gate" };
  if (sandbox && !key) return { kind: "sandbox", typecheck: "skip", why: "the sandbox runs on its own test backend and serves no customer; CI type-checks every pull request" };
  if (production && key) {
    const settings = gateSettings(env);
    if (settings.error) return { kind: "production", typecheck: "run", convexTypecheck: "enable", why: settings.error };
    const bypassed = settings.bypass === settings.sha;
    if (bypassed) return { kind: "production", typecheck: "run", convexTypecheck: "enable", why: "RELEASE_GATE_BYPASS: no CI result vouches for this commit, so the build checks types itself" };
    const app = covers(settings.required, "typecheck_app");
    const backend = covers(settings.required, "typecheck_convex");
    return {
      kind: "production",
      typecheck: app ? "skip" : "run",
      convexTypecheck: backend ? "disable" : "enable",
      why: app && backend ? `the release gate requires ${settings.required.join("; ")}, which proves both type checks passed on this commit` : "the release gate's required checks do not cover every type check, so the build checks the rest itself",
    };
  }
  if (production) return { kind: "production-no-key", typecheck: "run", why: "a production build without the release gate checks types itself" };
  if (env.VERCEL_ENV === "preview") {
    const on = (env.SELESTIAL_PREVIEW_TYPECHECK ?? "").trim().toLowerCase() === "on";
    return { kind: "preview", typecheck: on ? "run" : "skip", why: on ? "SELESTIAL_PREVIEW_TYPECHECK=on" : "previews do not wait for the release gate; CI type-checks every pull request" };
  }
  return { kind: "local", typecheck: "inherit", why: "CI and local builds keep the caller's SELESTIAL_BUILD_TYPECHECK" };
}

const seconds = (ms) => (Number.isFinite(ms) && ms >= 0 ? `${Math.floor(ms / 60_000)}m ${String(Math.round((ms % 60_000) / 1000)).padStart(2, "0")}s` : "n/a");

/**
 * The release report printed at the end of a production build log. `t` is scripts/next-build.mjs's timings file
 * plus { scriptStartedAt, deployEndedAt }. Pure.
 */
export function releaseReport(t, { sha = "", typecheck = "", convexTypecheck = "" } = {}) {
  const gate = t?.gate ?? {};
  const build = t?.build ?? {};
  const cmdEnded = Math.max(gate.endedAt ?? 0, build.endedAt ?? 0) || undefined;
  const stages = [
    ["Release gate (waiting for CI on this commit)", gate.waitedMs, `${gate.outcome ?? "unknown"}; ${gate.polls ?? 0} polls, ${gate.requests ?? 0} GitHub requests`],
    ["Site build (next build, alongside the gate)", build.ms, `type check: ${typecheck === "skip" ? "skipped, proved by CI" : "run here"}`],
    ["Backend push (Convex: bundle, schema, push)", cmdEnded && t?.deployEndedAt ? t.deployEndedAt - cmdEnded : undefined, `type check: ${convexTypecheck === "disable" ? "skipped, proved by CI" : "run here"}`],
    ["Build script total", t?.scriptStartedAt && t?.deployEndedAt ? t.deployEndedAt - t.scriptStartedAt : undefined, "Vercel's install before it and publishing after it are not included"],
  ];
  const timed = stages.slice(0, 3).filter(([, ms]) => Number.isFinite(ms));
  const slowest = timed.sort((a, b) => b[1] - a[1])[0];
  const idle = Number.isFinite(gate.endedAt) && Number.isFinite(build.endedAt) ? gate.endedAt - build.endedAt : undefined;
  const lines = [`Release report for ${sha.slice(0, 7) || "this build"}:`];
  for (const [name, ms, note] of stages) lines.push(`  ${name.padEnd(46)} ${seconds(ms).padStart(8)}   ${note}`);
  if (Number.isFinite(idle)) lines.push(idle > 0 ? `  The site was ready ${seconds(idle)} before CI finished: CI is the critical path.` : `  CI finished ${seconds(-idle)} before the site was built: the site build is the critical path.`);
  if (slowest) lines.push(`  Slowest stage: ${slowest[0]}.`);
  return lines.join("\n");
}
