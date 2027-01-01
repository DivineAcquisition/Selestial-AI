#!/usr/bin/env node
/**
 * A new owner's whole first day on the real stack: the marketing site, the built app, real sign-in, and a real Convex backend.
 *
 *   CLERK_SECRET_KEY=sk_test_… node tests/trial-owner/stack.mjs      (Docker needed; CI runs it on every pull request)
 *
 * Real: this checkout built by `next build` and served by `next start`; the DEVELOPMENT sign-in instance (accounts, codes,
 * tokens); a throwaway self-hosted Convex backend with this checkout's functions, scheduler and HTTP routes.
 * Stood in for, under their own names on this machine: billing (api.useautumn.com) and Stripe (api.stripe.com and its pages).
 * Email and texting are the product's own mock. Nobody is written to, and no money moves.
 *
 * The backend asks those names on port 443. Inside its container they are the container itself, which passes them on to the
 * stand-ins here (PASS_ON), so nothing on this machine needs port 443 or has to leave it free.
 *
 * On a machine with no development key, STACK_SIGN_IN_LINK (a one-time sign-in link for a test person) with STACK_PUBLISHABLE_KEY
 * runs everything after signing up. It says so, and CI never sets them.
 */
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { ConvexHttpClient } from "convex/browser";
import { build } from "esbuild";

import { testedSha } from "../../scripts/journey-evidence.mjs";
import { api, assertDevelopment } from "../e2e/auth-lib.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const NAME = "selestial-first-day";
/** The same pinned image as the backend journeys (.github/workflows/ci.yml). */
const IMAGE = process.env.CONVEX_BACKEND_IMAGE ?? "ghcr.io/convex/convex-backend:26984c6a3edad03fda0d181642f0eb25b1107ed2";
const BACKEND = "http://127.0.0.1:3230";
const APP = "http://localhost:3200";
/** Where the stand-ins for billing and Stripe answer on this machine (day.ts). */
const STAND_INS = 3232;
/** Run in the backend's container: port 443 there is the stand-ins' port here. Encrypted bytes go through untouched. */
const PASS_ON = `require("net").createServer((from) => {
  const to = require("net").connect(${STAND_INS}, "host.docker.internal");
  from.pipe(to).pipe(from);
  for (const [one, other] of [[from, to], [to, from]]) one.on("error", () => other.destroy());
}).listen(443, "127.0.0.1")`;
const SECRET = "first-day-only-secret-0123456789abcdef";
const byLink = process.env.STACK_SIGN_IN_LINK;
const shots = path.resolve(process.env.STACK_SHOTS ?? path.join(tmpdir(), "first-day"));
const work = mkdtempSync(path.join(tmpdir(), "first-day-"));
mkdirSync(shots, { recursive: true });

const sh = (command, args, options = {}) => execFileSync(command, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024, ...options });
/** Nothing of this machine's own settings: no deploy key, no address, no provider's key. */
const bare = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(CONVEX|VERCEL|CLERK|STRIPE|AUTUMN|OPENROUTER|ANTHROPIC|OPENAI|TELNYX|RESEND|NEXT_PUBLIC)/.test(name)));
const started = Date.now();
const say = (words) => console.log(`[${String(Math.round((Date.now() - started) / 1000)).padStart(3)} s] ${words}`);
const run = (command, args, options) =>
  new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: root, stdio: ["ignore", "pipe", "pipe"], ...options });
    let out = "";
    for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => (out += chunk));
    child.on("close", (code) => (code === 0 ? resolve(out) : reject(new Error(`${command} ${args.join(" ")} ended with ${code}\n${out.slice(-3000)}`))));
  });
async function answers(url, seconds) {
  for (let i = 0; i < seconds; i += 1) {
    if (await fetch(url).then((response) => response.ok, () => false)) return;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error(`${url} did not answer in ${seconds} seconds.`);
}

/** The development sign-in instance's address, and the public key that names it. */
async function signIn() {
  if (byLink) {
    const publishable = process.env.STACK_PUBLISHABLE_KEY ?? "";
    if (!publishable.startsWith("pk_test_")) throw new Error("STACK_PUBLISHABLE_KEY must be the development instance's (pk_test_…).");
    const address = `https://${Buffer.from(publishable.slice(8), "base64").toString("utf8").replace(/\$$/, "")}`;
    // The app holds no key and has no way out: what it asks the sign-in service for is its public keys, and day.ts passes those on.
    const none = Object.fromEntries(Object.keys(process.env).filter((name) => /proxy/i.test(name)).map((name) => [name, ""]));
    return { issuer: address, publishable, server: { ...none, CLERK_SECRET_KEY: "sk_test_none_on_this_machine", CLERK_API_URL: "http://127.0.0.1:3231" } };
  }
  await assertDevelopment();
  const { data } = await api("GET", "/domains");
  const issuer = data[0].frontend_api_url.replace(/\/$/, "");
  return { issuer, publishable: `pk_test_${Buffer.from(`${new URL(issuer).host}$`).toString("base64")}`, server: { CLERK_SECRET_KEY: process.env.CLERK_SECRET_KEY } };
}

/** Where outside addresses are reached through a proxy the container can't use, the stand-ins pass on the sign-in service's public keys. */
const relayed = (issuer) => (process.env.HTTPS_PROXY ? new URL(issuer).host : null);

/** A certificate for the stood-in names. The container trusts it beside the usual ones: it still checks sign-in tokens for real. */
function certificates(relay) {
  const at = (name) => path.join(work, name);
  sh("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-keyout", at("ca.key"), "-out", at("ca.crt"), "-subj", "/CN=Throwaway stand-in CA"]);
  sh("openssl", ["req", "-newkey", "rsa:2048", "-nodes", "-keyout", at("leaf.key"), "-out", at("leaf.csr"), "-subj", "/CN=api.stripe.com"]);
  writeFileSync(at("ext"), `subjectAltName=${["api.stripe.com", "api.useautumn.com", ...(relay ? [relay] : [])].map((name) => `DNS:${name}`).join(",")}\n`);
  sh("openssl", ["x509", "-req", "-in", at("leaf.csr"), "-CA", at("ca.crt"), "-CAkey", at("ca.key"), "-CAcreateserial", "-days", "2", "-extfile", at("ext"), "-out", at("leaf.crt")]);
  const system = process.env.SSL_CERT_FILE ?? "/etc/ssl/certs/ca-certificates.crt";
  mkdirSync(at("tls"));
  writeFileSync(at("tls/ca.crt"), `${existsSync(system) ? readFileSync(system, "utf8") : ""}\n${readFileSync(at("ca.crt"), "utf8")}`);
  return { key: at("leaf.key"), cert: at("leaf.crt"), dir: at("tls") };
}

/**
 * A brand-new backend starts every scheduled job it has at once, which no company's first day meets. The day begins when it
 * has answered quickly for five seconds running.
 */
async function settled() {
  const asking = new ConvexHttpClient(BACKEND);
  for (let quick = 0, tries = 0; quick < 5; tries += 1) {
    if (tries === 90) throw new Error("The backend was still busy 90 seconds after the deploy.");
    const asked = Date.now();
    const answered = await asking.query("agreements:currentTerms", {}).then(() => true, () => false);
    quick = answered && Date.now() - asked < 250 ? quick + 1 : 0;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
}

async function backend(issuer, tls, relay) {
  spawnSync("docker", ["rm", "-f", NAME]);
  sh("docker", ["run", "-d", "--name", NAME, ...["api.stripe.com", "api.useautumn.com", ...(relay ? [relay] : [])].flatMap((name) => ["--add-host", `${name}:127.0.0.1`]), "--add-host", "host.docker.internal:host-gateway", "-e", "SSL_CERT_FILE=/tls/ca.crt", "-e", "DISABLE_BEACON=true", "-v", `${tls.dir}:/tls:ro`, "-p", "127.0.0.1:3230:3210", IMAGE]);
  await answers(`${BACKEND}/version`, 90);
  sh("docker", ["exec", "-d", NAME, "node", "-e", PASS_ON]);
  const key = sh("docker", ["exec", NAME, "./generate_admin_key.sh"]).trim().split("\n").pop();
  const settings = {
    CLERK_JWT_ISSUER_DOMAIN: issuer, APP_ORIGIN: APP, LINK_ORIGIN: APP, SITE_ORIGIN: APP, ACTION_LINK_SECRET: SECRET, PUBLIC_FORM_SECRET: SECRET,
    // Plans as they are sold today: required, with the free trial.
    AGENT_PLAN_REQUIRED: "on", FREE_TRIAL: "on", EARLY_OFFER: "off", AUTUMN_SECRET_KEY: "am_sk_test_stand_in", BILLING_RATE_CARD: "fixture-2026-11",
    STRIPE_SECRET_KEY: "sk_test_only_key", STRIPE_PUBLISHABLE_KEY: "pk_test_only_key",
    EMAIL_PROVIDER: "mock", MESSAGING_PROVIDER: "mock", EMAIL_FROM: "Selestial <hello@mail.selestial.test>", SALES_REPLY_DOMAIN: "reply.selestial.test", CHAT_MODEL: "mock",
  };
  const set = await fetch(`${BACKEND}/api/v1/update_environment_variables`, { method: "POST", headers: { authorization: `Convex ${key}`, "content-type": "application/json" }, body: JSON.stringify({ changes: Object.entries(settings).map(([name, value]) => ({ name, value })) }) });
  if (!set.ok) throw new Error(`The backend refused its settings: ${set.status} ${await set.text()}`);
  await run("npx", ["convex", "deploy", "--yes", "--codegen", "disable", "--typecheck", "disable"], { env: { ...bare, CONVEX_SELF_HOSTED_URL: BACKEND, CONVEX_SELF_HOSTED_ADMIN_KEY: key } });
  await settled();
  const admin = new ConvexHttpClient(BACKEND);
  admin.setAdminAuth(key);
  /** Getting ready, before the day. A new backend limits what is written a second, and may still be writing its indexes. */
  const prepare = async (name, args) => {
    for (let tries = 0; ; tries += 1) {
      try {
        return await admin.mutation(name, args);
      } catch (error) {
        if (!String(error?.message ?? error).includes("TooManyWrites") || tries >= 20) throw error;
        await new Promise((resolve) => setTimeout(resolve, 2000));
      }
    }
  };
  // Launch is on sale, as it is live. Its release is recorded against a member of staff.
  await prepare("staff:grant", { email: "ops@selestial.test", name: "Ops", role: "admin" });
  await prepare("subscriptions:launchEssentialsOnce", {});
}

let app = null;
let code = 1;
try {
  const { issuer, publishable, server } = await signIn();
  const relay = relayed(issuer);
  const tls = certificates(relay);
  const site = { ...bare, NODE_ENV: "production", NEXT_PUBLIC_CONVEX_URL: BACKEND, NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: publishable, NEXT_PUBLIC_SITE_ORIGIN: APP, ...server, PUBLIC_FORM_SECRET: SECRET, SELESTIAL_BUILD_TYPECHECK: "skip" };
  await Promise.all([
    backend(issuer, tls, relay).then(() => say("The backend runs this checkout.")),
    process.env.STACK_BUILT === "1" ? null : run("npm", ["run", "build"], { env: site }).then(() => say("The app is built.")),
  ]);
  let log = "";
  app = spawn("npx", ["next", "start", "-p", "3200"], { cwd: root, env: site, stdio: ["ignore", "pipe", "pipe"], detached: true });
  for (const stream of [app.stdout, app.stderr]) stream.on("data", (chunk) => (log += chunk));
  await answers(APP, 60);
  say("The app is served.");
  const out = path.join(work, "day.mjs");
  await build({ entryPoints: [path.join(root, "tests/trial-owner/day.ts")], outfile: out, bundle: true, platform: "node", format: "esm", target: "node22", logLevel: "error", absWorkingDir: root, external: ["playwright"], banner: { js: `import { createRequire as __r } from 'node:module'; const require = __r(${JSON.stringify(path.join(root, "package.json"))});` } });
  code = await new Promise((resolve) => spawn("node", [out], { stdio: "inherit", env: { ...process.env, AUTH_E2E_BASE: APP, STACK_STAND_INS: String(STAND_INS), STACK_TLS_KEY: tls.key, STACK_TLS_CERT: tls.cert, STACK_SHOTS: shots, FIRST_DAY_SHA: testedSha(process.env, () => execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" })), ...(byLink ? { STACK_ISSUER: issuer } : {}), ...(relay ? { STACK_RELAY_SIGN_IN: relay } : {}) } }).on("close", (status) => resolve(status ?? 1)));
  if (code !== 0) {
    writeFileSync(path.join(shots, "app.log"), log);
    writeFileSync(path.join(shots, "backend.log"), spawnSync("sh", ["-c", `docker logs ${NAME} 2>&1 | tail -n 4000`], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).stdout ?? "");
  }
  say(code === 0 ? "The whole day went through." : `The day stopped. Screenshots and logs: ${shots}`);
} catch (error) {
  console.error(String(error?.stack ?? error).slice(-4000));
} finally {
  if (app) try { process.kill(-app.pid); } catch { /* It had already ended. */ }
  if (process.env.STACK_KEEP !== "1") spawnSync("docker", ["rm", "-f", NAME]);
  rmSync(work, { recursive: true, force: true });
}
process.exit(code);
