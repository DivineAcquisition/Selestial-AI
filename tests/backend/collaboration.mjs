#!/usr/bin/env node
/**
 * Agents working together on a real Convex backend, under load and while things go wrong. Run by hand (Docker needed):
 *
 *   node tests/backend/collaboration.mjs                 every phase (chaos alone takes up to half an hour: the waits
 *                                                        between tries are the product's own)
 *   node tests/backend/collaboration.mjs calm steps      only these
 *   node tests/backend/collaboration.mjs rush            the office and the crew all pressing at the same moment, and the Inbox's
 *                                                        writing help with the backend killed under it (about eight minutes)
 *   STRESS_SIZE=2 STRESS_SEED=11 …                       twice the people; another run of the same dice
 *
 *   STRESS_DOLLARS=2 … live                              the request with a real model, through this machine's own access to
 *                                                        OpenRouter. It costs money, and stops at that many dollars
 *
 * It starts a throwaway backend in a container of its own, deploys this checkout to it (never anywhere else: the deploy is
 * given that address and no other key), and stands in for the model and billing on this machine under their own names
 * (collaboration/standins.ts). Texting and email are the product's own mock. Nothing leaves this machine, and the
 * container is removed at the end; STRESS_KEEP=1 keeps it.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { build } from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const here = path.join(root, "tests/backend/collaboration");
const NAME = "selestial-collab-stress";
const phases = process.argv.slice(2).length ? process.argv.slice(2) : ["calm", "steps", "volume", "chaos"];
const IMAGE = process.env.STRESS_IMAGE ?? "ghcr.io/convex/convex-backend:latest";
const PORT = 3290;
const URL_ = `http://127.0.0.1:${PORT}`;
/** STRESS_REUSE=1: the backend a run with STRESS_KEEP=1 left behind, as it was deployed then. */
const reuse = process.env.STRESS_REUSE === "1";
const work = process.env.STRESS_KEEP || reuse ? path.join(tmpdir(), NAME) : mkdtempSync(path.join(tmpdir(), "collab-stress-"));
const sh = (command, args, options = {}) => execFileSync(command, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], ...options });

/** A certificate for the three names, trusted by this one container only. */
function certificates() {
  const dir = path.join(work, "tls");
  mkdirSync(dir);
  const at = (name) => path.join(dir, name);
  sh("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-keyout", at("ca.key"), "-out", at("ca.crt"), "-subj", "/CN=Throwaway stand-in CA"]);
  sh("openssl", ["req", "-newkey", "rsa:2048", "-nodes", "-keyout", at("leaf.key"), "-out", at("leaf.csr"), "-subj", "/CN=openrouter.ai"]);
  writeFileSync(at("ext"), "subjectAltName=DNS:openrouter.ai,DNS:api.useautumn.com,DNS:api.anthropic.com\n");
  sh("openssl", ["x509", "-req", "-in", at("leaf.csr"), "-CA", at("ca.crt"), "-CAkey", at("ca.key"), "-CAcreateserial", "-days", "2", "-extfile", at("ext"), "-out", at("leaf.crt")]);
  return { dir, key: at("leaf.key"), cert: at("leaf.crt") };
}

/** This checkout with the seed beside its functions. The repository itself is never written to. */
function checkout() {
  const dir = path.join(work, "app");
  mkdirSync(dir);
  const skip = new Set(["node_modules", ".git", ".next", ".cache", "public", "docs", ".env", ".env.local"]);
  for (const name of readdirSync(root)) if (!skip.has(name)) cpSync(path.join(root, name), path.join(dir, name), { recursive: true });
  symlinkSync(path.join(root, "node_modules"), path.join(dir, "node_modules"));
  writeFileSync(path.join(dir, "convex/collabStress.ts"), readFileSync(path.join(here, "seed.ts"), "utf8").replaceAll('"../../../convex/', '"./'));
  return dir;
}

/** Nothing of this machine's own settings: no deploy key, no address, no provider's key. */
const bare = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(CONVEX|VERCEL|CLERK|STRIPE|AUTUMN|OPENROUTER|ANTHROPIC|OPENAI|TELNYX|RESEND)/.test(name)));

/** A new backend with this checkout on it, and what signs in to it. */
async function deployed() {
  rmSync(work, { recursive: true, force: true });
  mkdirSync(work, { recursive: true });
  const tls = certificates();
  spawnSync("docker", ["rm", "-f", NAME]);
  sh("docker", ["run", "-d", "--name", NAME, "--add-host", "openrouter.ai:host-gateway", "--add-host", "api.useautumn.com:host-gateway", "--add-host", "api.anthropic.com:host-gateway", "-e", "SSL_CERT_FILE=/tls/ca.crt", "-e", "DISABLE_BEACON=true", "-v", `${tls.dir}:/tls:ro`, "-p", `127.0.0.1:${PORT}:3210`, IMAGE]);
  for (let i = 0; i < 60; i++) {
    if (await fetch(`${URL_}/version`).then((answer) => answer.ok, () => false)) break;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  const key = sh("docker", ["exec", NAME, "./generate_admin_key.sh"]).trim().split("\n").pop();
  const env = { ...bare, CONVEX_SELF_HOSTED_URL: URL_, CONVEX_SELF_HOSTED_ADMIN_KEY: key };
  const app = checkout();
  const convex = (...args) => sh("npx", ["convex", ...args], { cwd: app, env, maxBuffer: 64 * 1024 * 1024 });
  const settings = { CLERK_JWT_ISSUER_DOMAIN: "none", MESSAGING_PROVIDER: "mock", CHAT_MODEL: "mock", AGENT_LLM_PROVIDER: "openrouter", OPENROUTER_API_KEY: "sk-or-stand-in", INBOX_AI_MODEL: "claude", ANTHROPIC_API_KEY: "sk-ant-stand-in", AUTUMN_SECRET_KEY: "am_sk_test_stand_in", BILLING_RATE_CARD: "fixture-2026-11", FREE_TRIAL: "off", AGENT_EVENTS_DEFAULT: "off", ACTION_LINK_SECRET: "stress-only-secret-for-action-links-0123456789" };
  for (const [name, value] of Object.entries(settings)) convex("env", "set", name, value);
  console.log("Deploying this checkout to the throwaway backend…");
  convex("deploy", "--yes", ...(process.env.STRESS_TYPECHECK ? [] : ["--typecheck", "disable"]));
  return { tls, env };
}

let code = 0;
try {
  const saved = path.join(work, "backend.json");
  const { tls, env } = reuse && existsSync(saved) ? JSON.parse(readFileSync(saved, "utf8")) : await deployed();
  if (process.env.STRESS_KEEP) writeFileSync(saved, JSON.stringify({ tls, env }));
  const out = path.join(work, "run.mjs");
  await build({ entryPoints: [path.join(here, "run.ts")], outfile: out, bundle: true, platform: "node", format: "esm", target: "node22", logLevel: "error", absWorkingDir: root, nodePaths: [path.join(root, "node_modules")], banner: { js: "import { createRequire as __r } from 'node:module'; const require = __r(import.meta.url);" } });
  for (const phase of phases) {
    console.log(`\n${phase}`);
    const report = process.env.STRESS_REPORTS ? path.join(process.env.STRESS_REPORTS, `${phase}.json`) : "";
    const ran = spawnSync("node", [out], { stdio: "inherit", env: { ...bare, ...Object.fromEntries(Object.entries(env).filter(([name]) => name.startsWith("CONVEX_SELF_HOSTED"))), STRESS_PHASE: phase, STRESS_CONTAINER: NAME, STRESS_TLS_KEY: tls.key, STRESS_TLS_CERT: tls.cert, STRESS_REPORT: report } });
    if (ran.status !== 0) code = 1;
  }
} catch (error) {
  code = 1;
  console.error(String(error.stderr || error.stack || error).slice(-3000));
} finally {
  if (process.env.STRESS_LOGS) writeFileSync(process.env.STRESS_LOGS, spawnSync("docker", ["logs", NAME], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 }).stderr ?? "");
  if (!process.env.STRESS_KEEP && !reuse) {
    spawnSync("docker", ["rm", "-f", NAME]);
    rmSync(work, { recursive: true, force: true });
  }
}
process.exit(code);
