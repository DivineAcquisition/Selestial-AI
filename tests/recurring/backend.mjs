/** A throwaway Convex backend on this machine for Recurring's tests, with this checkout on it. Docker is needed. */
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { ConvexHttpClient } from "convex/browser";

import { bare, permitted } from "./targets.mjs";

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
/** The same pinned image as the backend journeys (.github/workflows/ci.yml). */
const IMAGE = process.env.CONVEX_BACKEND_IMAGE ?? "ghcr.io/convex/convex-backend:26984c6a3edad03fda0d181642f0eb25b1107ed2";
export const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
export const WEBHOOK_SECRET = "whsec_recurring_load_only";

/** An empty backend in a container of its own. An existing one of this name is this suite's, left from a run that stopped. */
export async function start(name, port) {
  const url = permitted(`http://127.0.0.1:${port}`, {});
  spawnSync("docker", ["rm", "-f", name]);
  execFileSync("docker", ["run", "-d", "--name", name, "-e", "DISABLE_BEACON=true", "-p", `127.0.0.1:${port}:3210`, "-p", `127.0.0.1:${port + 1}:3211`, IMAGE], { stdio: ["ignore", "ignore", "inherit"] });
  for (let i = 0; !(await fetch(`${url}/version`).then((answer) => answer.ok, () => false)); i += 1) {
    if (i === 60) throw new Error(`${name} did not start in a minute.`);
    await pause(1000);
  }
  return { name, url, site: `http://127.0.0.1:${port + 1}`, key: execFileSync("docker", ["exec", name, "./generate_admin_key.sh"], { encoding: "utf8" }).trim().split("\n").pop() };
}
export const stop = (backend) => void spawnSync("docker", ["rm", "-f", backend.name]);

/** This checkout's functions with the seed beside them, in a copy: the repository is never written to. */
export function deploy(backend, { seed = true } = {}) {
  permitted(backend.url, {});
  const copy = mkdtempSync(path.join(tmpdir(), "recurring-load-"));
  const env = { ...bare(), CONVEX_SELF_HOSTED_URL: backend.url, CONVEX_SELF_HOSTED_ADMIN_KEY: backend.key };
  const convex = (...args) => execFileSync("npx", ["convex", ...args], { cwd: copy, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024 });
  try {
    for (const name of readdirSync(root)) if (["convex", "billing", "package.json", "convex.json", "tsconfig.json", "src"].includes(name)) cpSync(path.join(root, name), path.join(copy, name), { recursive: true });
    symlinkSync(path.join(root, "node_modules"), path.join(copy, "node_modules"));
    if (seed) writeFileSync(path.join(copy, "convex/recurringLoad.ts"), readFileSync(path.join(root, "tests/recurring/seed.ts"), "utf8").replaceAll('"../../convex/', '"./'));
    for (const [name, value] of Object.entries({ CLERK_JWT_ISSUER_DOMAIN: "none", RECURRING_WORKSPACE: "on", ACTION_LINK_SECRET: "load-only-secret-0123456789abcdef0123456789", MESSAGING_PROVIDER: "mock", EMAIL_PROVIDER: "mock", STRIPE_CONNECT_WEBHOOK_SECRET: WEBHOOK_SECRET })) convex("env", "set", name, value);
    convex("deploy", "--yes", "--typecheck", "disable", "--codegen", "disable");
  } catch (error) {
    throw new Error(String(error.stderr || error.stack || error).slice(-2500));
  } finally {
    rmSync(copy, { recursive: true, force: true });
  }
}

export function signedIn(backend, subject) {
  const client = new ConvexHttpClient(backend.url, { logger: false });
  const issuer = "https://load.selestial.test";
  client.setAdminAuth(backend.key, subject === null ? undefined : { issuer, subject, tokenIdentifier: `${issuer}|${subject}`, email: `${subject}@example.com`, emailVerified: true, name: subject, fva: [1, 1] });
  return client;
}
/** A new backend limits what is written a second. Anything the app itself said is an answer, and is never tried again. */
export async function patiently(work) {
  for (let tries = 0; ; tries += 1) {
    try {
      return await work();
    } catch (error) {
      if (error?.data !== undefined || tries >= 20) throw error;
      await pause(500 + tries * 250);
    }
  }
}
