#!/usr/bin/env node
/**
 * Whether the sign-in service that tests use asks new people for the same things as the live one.
 *
 *   node scripts/sign-in-parity.mjs
 *
 * CI signs up in Clerk's DEVELOPMENT instance; customers sign up in the LIVE one. Each has its own settings, changed by hand in
 * the dashboard. When they differ, a green sign-up in CI says nothing about a customer's. It happened: from late December 2026
 * the live one needed a confirmed phone number and a last name, development needed neither.
 *
 * Reads only the settings page each instance publishes for every visitor's browser (/v1/environment). No key, nothing written.
 */
import { pathToFileURL } from "node:url";

export const LIVE = "https://clerk.selestial.io";
export const DEVELOPMENT = "https://first-opossum-325.clerk.accounts.dev";

const ASKED = { email_address: "Email", phone_number: "Phone number", first_name: "First name", last_name: "Last name", username: "Username", password: "Password" };

/** What an instance asks of a new person, in the few facts that change what a person meets at sign-up. */
export function asks(settings) {
  const facts = {};
  for (const [field, label] of Object.entries(ASKED)) {
    const row = settings?.attributes?.[field] ?? {};
    facts[label] = !row.enabled ? "not asked" : `${row.required ? "required" : "optional"}${row.verify_at_sign_up ? ", confirmed at sign-up" : ""}`;
  }
  facts["Shortest password"] = String(settings?.password_settings?.min_length ?? "not known");
  facts["Continue with Google"] = settings?.social?.oauth_google?.enabled ? "on" : "off";
  facts["Agreement to the terms"] = settings?.sign_up?.legal_consent_enabled ? "required" : "not asked";
  facts["Who can sign up"] = String(settings?.sign_up?.mode ?? "not known");
  return facts;
}

/** The facts that differ, live first. */
export function differences(live, development) {
  const [ours, theirs] = [asks(live), asks(development)];
  return Object.keys(ours).filter((fact) => ours[fact] !== theirs[fact]).map((fact) => ({ fact, live: ours[fact], development: theirs[fact] }));
}

async function settingsOf(origin) {
  const response = await fetch(`${origin}/v1/environment`, { signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error(`${origin} answered ${response.status}`);
  const settings = (await response.json())?.user_settings;
  // Without this, two unreadable answers would look alike and pass.
  if (!settings?.attributes?.email_address) throw new Error(`${origin} did not say what it asks for`);
  return settings;
}

async function main() {
  const found = differences(await settingsOf(LIVE), await settingsOf(DEVELOPMENT));
  if (found.length === 0) return console.log("New people are asked for the same things in development and live.");
  console.error("Development asks new people for different things than live, so a sign-up that passes here can fail for a customer:\n");
  for (const row of found) console.error(`  ${row.fact}: live "${row.live}", development "${row.development}"`);
  console.error("\nMake development match in the Clerk dashboard (Selestial, Development, User & authentication).");
  process.exitCode = 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) await main();
