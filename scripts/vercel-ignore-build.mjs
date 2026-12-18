#!/usr/bin/env node
/**
 * Vercel's Ignored Build Step (vercel.json `ignoreCommand`). Vercel runs it before installing anything and
 * SKIPS the build when it exits 0; any other exit code builds. So every doubt builds: only a change that is
 * documentation from end to end (scripts/change-scope.mjs, category "docs") is skipped.
 *
 * The comparison is against what is deployed, not against the previous commit: VERCEL_GIT_PREVIOUS_SHA is the
 * commit of the last SUCCESSFUL deployment for this branch (for `main`, the live site). A documentation commit
 * that follows a code commit whose build failed still builds, because the code is in the difference.
 * A branch's first preview, with no previous deployment, compares against where it left `main`.
 *
 * It never deploys and never skips the release gate: a skipped build publishes nothing, and the live site and
 * backend stay exactly as they are. Set SELESTIAL_FORCE_BUILD=1 (any environment) to always build.
 * See docs/foundation/10-delivery-pipeline.md.
 */
import { spawnSync } from "node:child_process";

import { classify, needsBuild, parseNameStatus } from "./change-scope.mjs";

const BUILD = 1;
const SKIP = 0;

const git = (args, timeout = 60_000) => spawnSync("git", args, { encoding: "utf8", timeout, maxBuffer: 64 * 1024 * 1024 });
const isSha = (value) => /^[0-9a-f]{40}$/i.test(value ?? "");

/** Makes sure a commit is in the (shallow) clone, fetching just that commit from the public repository if needed. */
function ensureCommit(sha, remote) {
  if (git(["cat-file", "-e", `${sha}^{commit}`]).status === 0) return true;
  for (const source of ["origin", remote].filter(Boolean)) {
    if (git(["fetch", "--no-tags", "--depth=1", source, sha], 120_000).status === 0 && git(["cat-file", "-e", `${sha}^{commit}`]).status === 0) return true;
  }
  return false;
}

/** Where a new branch left main, from GitHub (public repository; anonymous is enough, and a failure just builds). */
async function mergeBase(env, fetchImpl) {
  const owner = env.VERCEL_GIT_REPO_OWNER;
  const repo = env.VERCEL_GIT_REPO_SLUG;
  const sha = env.VERCEL_GIT_COMMIT_SHA;
  if (!owner || !repo || !isSha(sha)) return null;
  try {
    const response = await fetchImpl(`https://api.github.com/repos/${owner}/${repo}/compare/main...${sha}`, { headers: { accept: "application/vnd.github+json", "user-agent": "selestial-ignore-step" }, signal: AbortSignal.timeout(10_000) });
    if (!response.ok) return null;
    const body = await response.json();
    return isSha(body?.merge_base_commit?.sha) ? body.merge_base_commit.sha : null;
  } catch {
    return null;
  }
}

/** The only branch the presenter demo is built from, and only by its own project (docs/environments/05-release.md). */
export const DEMO_RELEASE_BRANCH = "release/demo";

/** Decides. Returns { exit, why }. Exported for tests; `deps` replace git and the network. */
export async function decideIgnore(env, { ensure = ensureCommit, diff = (base, head) => {
  const result = git(["diff", "--name-status", "-M", "-z", base, head]);
  return result.status === 0 ? parseNameStatus(result.stdout) : null;
}, fetchImpl = globalThis.fetch } = {}) {
  if ((env.SELESTIAL_FORCE_BUILD ?? "").trim() === "1") return { exit: BUILD, why: "SELESTIAL_FORCE_BUILD=1" };
  // The demo site is a stable version for recordings: it builds its production branch (release/demo) only, never a
  // preview of an unfinished branch (docs/environments/05-release.md).
  if ((env.NEXT_PUBLIC_PRESENTER_DEMO ?? "").trim().toLowerCase() === "on" && env.VERCEL_ENV !== "production") return { exit: SKIP, why: "the demo builds only its release branch; previews are built by the sandbox and the main project" };
  // release/demo belongs to the selestial-demo project alone: its production builds come from that branch only, and no
  // other project (the main one included) builds it.
  const ref = (env.VERCEL_GIT_COMMIT_REF ?? "").trim();
  const demo = (env.NEXT_PUBLIC_PRESENTER_DEMO ?? "").trim().toLowerCase() === "on";
  if (demo && ref && ref !== DEMO_RELEASE_BRANCH) return { exit: SKIP, why: `the demo builds only ${DEMO_RELEASE_BRANCH}, not ${ref}` };
  if (!demo && ref === DEMO_RELEASE_BRANCH) return { exit: SKIP, why: `${DEMO_RELEASE_BRANCH} is built by the selestial-demo project only` };
  const head = env.VERCEL_GIT_COMMIT_SHA?.trim();
  if (!isSha(head)) return { exit: BUILD, why: "the commit being built is unknown" };
  let base = env.VERCEL_GIT_PREVIOUS_SHA?.trim();
  let against = "the last successful deployment of this branch";
  if (!isSha(base)) {
    if (env.VERCEL_ENV !== "preview") return { exit: BUILD, why: "there is no previous successful deployment to compare with" };
    base = await mergeBase(env, fetchImpl);
    against = "where this branch left main";
    if (!isSha(base)) return { exit: BUILD, why: "a new branch, and where it left main could not be found" };
  }
  if (base.toLowerCase() === head.toLowerCase()) return { exit: BUILD, why: "the same commit as the last deployment (a redeploy)" };
  const remote = env.VERCEL_GIT_REPO_OWNER && env.VERCEL_GIT_REPO_SLUG ? `https://github.com/${env.VERCEL_GIT_REPO_OWNER}/${env.VERCEL_GIT_REPO_SLUG}.git` : null;
  if (!ensure(base, remote)) return { exit: BUILD, why: `${base.slice(0, 7)} (${against}) could not be fetched to compare with` };
  const classification = classify(diff(base, head));
  const verdict = needsBuild(classification);
  return { exit: verdict.build ? BUILD : SKIP, why: `${verdict.why}, compared with ${base.slice(0, 7)} (${against})`, classification };
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  let decision;
  try {
    decision = await decideIgnore(process.env);
  } catch (error) {
    decision = { exit: BUILD, why: `the check failed (${error instanceof Error ? error.message : String(error)})` };
  }
  console.log(decision.exit === SKIP ? `Build skipped: ${decision.why}. The live site and backend are unchanged.` : `Building: ${decision.why}.`);
  for (const reason of decision.classification?.reasons ?? []) console.log(`  ${reason}`);
  process.exit(decision.exit);
}
