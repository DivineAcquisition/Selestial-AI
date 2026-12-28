/**
 * Builds the real website once for the booking journey, pointed at the backend in ./backend.ts, and makes the throwaway
 * certificate that backend answers with. Nothing is deployed: it is `next build` with an address on this machine.
 *
 * BOOKING_KEEP_BUILD=1 reuses the last build, for working on the checks themselves.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";

export const BACKEND_PORT = 4443;
export const SITE_PORT = 3401;
const root = path.resolve(import.meta.dirname, "../..");
export const CERTS = path.join(root, "node_modules/.cache/selestial-booking");

/** Everything the site is told. No key here belongs to a real account. */
export const SITE_ENV: Record<string, string> = {
  NEXT_PUBLIC_CONVEX_URL: `https://127.0.0.1:${BACKEND_PORT}`,
  NEXT_PUBLIC_SITE_ORIGIN: "https://selestial.example",
  LINK_ORIGIN: `http://127.0.0.1:${SITE_PORT}`,
  PUBLIC_FORM_SECRET: "public-form-secret-for-tests-0123456789",
  NODE_EXTRA_CA_CERTS: path.join(CERTS, "ca.pem"),
  NEXT_TELEMETRY_DISABLED: "1",
};

/** This process's settings without anything that could reach a real service or deploy. */
export function siteEnv(): NodeJS.ProcessEnv {
  const kept = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(CONVEX_|VERCEL|CLERK_|NEXT_PUBLIC_|STRIPE_|SQUARE_|VITEST|NODE_ENV$)/.test(name)));
  return { ...kept, ...SITE_ENV } as unknown as NodeJS.ProcessEnv;
}

function run(command: string, args: string[], env: NodeJS.ProcessEnv = process.env) {
  const done = spawnSync(command, args, { cwd: root, env, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (done.status !== 0) throw new Error(`${command} ${args[0]} failed:\n${`${done.stdout}\n${done.stderr}`.slice(-4000)}`);
}

export default function setup() {
  mkdirSync(CERTS, { recursive: true });
  const at = (name: string) => path.join(CERTS, name);
  if (!existsSync(at("cert.pem"))) {
    run("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "30", "-keyout", at("ca.key"), "-out", at("ca.pem"), "-subj", "/CN=Selestial booking journey"]);
    run("openssl", ["req", "-newkey", "rsa:2048", "-nodes", "-keyout", at("key.pem"), "-out", at("req.pem"), "-subj", "/CN=127.0.0.1", "-addext", "subjectAltName=IP:127.0.0.1"]);
    run("openssl", ["x509", "-req", "-in", at("req.pem"), "-CA", at("ca.pem"), "-CAkey", at("ca.key"), "-CAcreateserial", "-days", "30", "-copy_extensions", "copy", "-out", at("cert.pem")]);
  }
  if (process.env.BOOKING_KEEP_BUILD && existsSync(path.join(root, ".next/BUILD_ID"))) return;
  // Types are checked by `npm run typecheck`, as in CI's own build job.
  run("npx", ["next", "build"], { ...siteEnv(), SELESTIAL_BUILD_TYPECHECK: "skip" });
}
