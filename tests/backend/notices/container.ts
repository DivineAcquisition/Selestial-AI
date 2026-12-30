/** The throwaway backend: its container, its clock, its certificate and this checkout's functions on it. */
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import path from "node:path";

export const root = path.resolve(import.meta.dirname, "../../..");
export const WORK = path.join(root, "node_modules/.cache/selestial-notices");
export const NAME = "selestial-notices";
export const PORT = 3390;
export const HOOKS = 3391;
export const URL_ = `http://127.0.0.1:${PORT}`;
export const SITE_URL_ = `http://127.0.0.1:${HOOKS}`;
const IMAGE = process.env.STRESS_IMAGE ?? "ghcr.io/convex/convex-backend:latest";
/** libfaketime (Debian and Ubuntu: apt-get install libfaketime): the backend's own clock is moved, not the product's idea of time. */
const CLOCK = ["/usr/lib/x86_64-linux-gnu/faketime/libfaketimeMT.so.1", "/usr/lib/aarch64-linux-gnu/faketime/libfaketimeMT.so.1"].find((at) => existsSync(at));

export const sh = (command: string, args: string[], options: object = {}) => execFileSync(command, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024, ...options }) as string;
const at = (...parts: string[]) => path.join(WORK, ...parts);

/** Nothing of this machine's own settings: no deploy key, no address, no provider's key. */
export const bare = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(CONVEX|VERCEL|CLERK|STRIPE|SQUARE|AUTUMN|OPENROUTER|ANTHROPIC|OPENAI|TELNYX|RESEND|NEXT_PUBLIC|VITEST|NODE_ENV$)/.test(name))) as NodeJS.ProcessEnv;

/** How far ahead of this machine the backend's clock is, in milliseconds. Written with a rename, so it is never half read. */
export function setAhead(ms: number) {
  writeFileSync(at("clock/next"), `+${(ms / 1000).toFixed(3)}\n`);
  renameSync(at("clock/next"), at("clock/at"));
}
export const ahead = () => Math.round(Number(readFileSync(at("clock/at"), "utf8")) * 1000);

export async function answering() {
  for (let i = 0; i < 300; i += 1) {
    if (await fetch(`${URL_}/version`).then((answer) => answer.ok, () => false)) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`The backend didn't come back:\n${spawnSync("docker", ["logs", "--tail", "30", NAME], { encoding: "utf8" }).stderr}`);
}

function certificates() {
  mkdirSync(at("tls"), { recursive: true });
  const names = ["api.telnyx.com", "api.resend.com"];
  // Longer than the days the clock is moved over.
  sh("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "800", "-keyout", at("tls/ca.key"), "-out", at("tls/ca.crt"), "-subj", "/CN=Throwaway stand-in CA"]);
  sh("openssl", ["req", "-newkey", "rsa:2048", "-nodes", "-keyout", at("tls/leaf.key"), "-out", at("tls/leaf.csr"), "-subj", `/CN=${names[0]}`]);
  writeFileSync(at("tls/ext"), `subjectAltName=${names.map((name) => `DNS:${name}`).join(",")}\n`);
  sh("openssl", ["x509", "-req", "-in", at("tls/leaf.csr"), "-CA", at("tls/ca.crt"), "-CAkey", at("tls/ca.key"), "-CAcreateserial", "-days", "800", "-extfile", at("tls/ext"), "-out", at("tls/leaf.crt")]);
}

/** This checkout with the seed beside its functions. The repository itself is never written to. */
export function checkout(to = at("app")) {
  rmSync(to, { recursive: true, force: true });
  mkdirSync(to, { recursive: true });
  const skip = new Set(["node_modules", ".git", ".next", ".cache", "public", "docs", ".env", ".env.local"]);
  for (const name of readdirSync(root)) if (!skip.has(name)) cpSync(path.join(root, name), path.join(to, name), { recursive: true });
  symlinkSync(path.join(root, "node_modules"), path.join(to, "node_modules"));
  writeFileSync(path.join(to, "convex/noticesStress.ts"), readFileSync(path.join(import.meta.dirname, "seed.ts"), "utf8").replaceAll('"../../../convex/', '"./'));
  return to;
}

/** Settings are written in one request; the command line writes one at a time. */
export async function configure(url: string, key: string, settings: Record<string, string | null>) {
  const answer = await fetch(`${url}/api/update_environment_variables`, { method: "POST", headers: { authorization: `Convex ${key}`, "content-type": "application/json" }, body: JSON.stringify({ changes: Object.entries(settings).map(([name, value]) => ({ name, value })) }) });
  if (!answer.ok) throw new Error(`The settings weren't taken (${answer.status}): ${(await answer.text()).slice(0, 300)}`);
}

export type Saved = { key: string; publicKey: string; privateKey: string; emailSecret: string };

/** A new backend with this checkout on it, its clock at `start`. */
export async function deployed(start: number, settings: (keys: Omit<Saved, "key">) => Record<string, string>, keys: Omit<Saved, "key">): Promise<Saved> {
  if (!CLOCK) throw new Error("libfaketime isn't installed: apt-get install libfaketime.");
  spawnSync("docker", ["rm", "-f", NAME]);
  rmSync(WORK, { recursive: true, force: true });
  mkdirSync(at("clock"), { recursive: true });
  cpSync(CLOCK, at("clock/lib.so"), { dereference: true });
  setAhead(start - Date.now());
  certificates();
  // The clock is this container's alone, and its timers keep real time. It has no name server and trusts only its own /tls
  // certificate, so a request to anyone but the stand-ins finds nobody. As many functions run at once as there are processors:
  // each loads the product's code for a third of a second here, and a crowd of them would only run into the one-second limit.
  const width = String(Math.max(4, availableParallelism() + 1));
  const limits = { APPLICATION_MAX_CONCURRENT_MUTATIONS: width, APPLICATION_MAX_CONCURRENT_QUERIES: width, DATABASE_UDF_USER_TIMEOUT_SECONDS: "3" };
  sh("docker", ["run", "-d", "--name", NAME, "--dns", "127.0.0.1", ...Object.entries(limits).flatMap(([name, value]) => ["-e", `${name}=${value}`]), "--add-host", "api.telnyx.com:host-gateway", "--add-host", "api.resend.com:host-gateway", "-e", "SSL_CERT_FILE=/tls/ca.crt", "-e", "DISABLE_BEACON=true", "-e", `CONVEX_CLOUD_ORIGIN=${URL_}`, "-e", `CONVEX_SITE_ORIGIN=${SITE_URL_}`, "-e", "LD_PRELOAD=/clock/lib.so", "-e", "FAKETIME_TIMESTAMP_FILE=/clock/at", "-e", "FAKETIME_CACHE_DURATION=1", "-e", "DONT_FAKE_MONOTONIC=1", "-v", `${at("clock")}:/clock:ro`, "-v", `${at("tls")}:/tls:ro`, "-p", `127.0.0.1:${PORT}:3210`, "-p", `127.0.0.1:${HOOKS}:3211`, IMAGE]);
  await answering();
  const key = sh("docker", ["exec", NAME, "./generate_admin_key.sh"]).trim().split("\n").pop()!;
  await configure(URL_, key, settings(keys));
  console.log("Deploying this checkout to the throwaway backend…");
  const deploy = spawnSync("npx", ["convex", "deploy", "--yes", "--typecheck", "disable", "--codegen", "disable"], { cwd: checkout(), env: { ...bare, CONVEX_SELF_HOSTED_URL: URL_, CONVEX_SELF_HOSTED_ADMIN_KEY: key }, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (deploy.status !== 0) throw new Error(`The deploy failed:\n${`${deploy.stdout}\n${deploy.stderr}`.slice(-3000)}`);
  const saved = { key, ...keys };
  writeFileSync(at("backend.json"), JSON.stringify(saved), { mode: 0o600 });
  return saved;
}
export const savedBackend = (): Saved | null => (existsSync(at("backend.json")) && spawnSync("docker", ["inspect", "-f", "{{.State.Running}}", NAME], { encoding: "utf8" }).stdout?.trim() === "true" ? (JSON.parse(readFileSync(at("backend.json"), "utf8")) as Saved) : null);

/** Stopped, its clock moved, started again. Whatever came due meanwhile runs as it starts, as after a real outage. */
export async function restartAt(time: number | null, how: "stop" | "kill" = "stop") {
  sh("docker", how === "kill" ? ["kill", NAME] : ["stop", "-t", "1", NAME]);
  if (time !== null) setAhead(time - Date.now());
  sh("docker", ["start", NAME]);
  await answering();
}
export function removed() {
  spawnSync("docker", ["rm", "-f", NAME]);
  rmSync(WORK, { recursive: true, force: true });
}
