/**
 * Checks that a sign-in instance is set up the way Selestial's screens need, and says what is not.
 *
 *   node scripts/auth-doctor.mjs            read-only: prints each check
 *   node scripts/auth-doctor.mjs --fix      also does the two things the service's API allows:
 *                                           makes the record's token template, turns its organizations off
 *   ... --fix --live                        the same on a live instance, on purpose
 *   ... --sms-selestial                     Selestial delivers Clerk's SMS (through Telnyx) for every template
 *                                           Clerk lets be switched; needs the code sender set up first
 *   ... --sms-clerk                         back to Clerk delivering every SMS (the failover)
 *
 * Reads NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY and CLERK_SECRET_KEY from the environment. Prints no secret.
 * The rest (which details sign-up asks for, how email is confirmed) can only be changed in the
 * sign-in service's dashboard; docs/foundation/03-authentication.md says where.
 */
import { templates } from "./auth-emails.mjs";

const API = "https://api.clerk.com/v1";
const fix = process.argv.includes("--fix");
const liveOk = process.argv.includes("--live");
const smsToSelestial = process.argv.includes("--sms-selestial");
const smsToClerk = process.argv.includes("--sms-clerk");

/** The claims the record needs in its token. Without the email and its confirmed status, nobody can be invited. */
export const RECORD_TOKEN = { name: "convex", claims: { aud: "convex", name: "{{user.full_name}}", email: "{{user.primary_email_address}}", email_verified: "{{user.email_verified}}" }, lifetime: 60, allowed_clock_skew: 5 };

async function api(method, path, body) {
  const key = process.env.CLERK_SECRET_KEY;
  if (!key) throw new Error("CLERK_SECRET_KEY is not set.");
  const response = await fetch(`${API}${path}`, { method, headers: { authorization: `Bearer ${key}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const json = await response.json().catch(() => null);
  if (!response.ok) throw new Error(`${method} ${path} answered ${response.status}: ${(json?.errors ?? []).map((row) => row.code).join(", ") || "no detail"}`);
  return json;
}

function frontend() {
  const encoded = process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY?.trim().split("_")[2];
  if (!encoded) throw new Error("NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY is not set.");
  return `https://${Buffer.from(encoded, "base64").toString("utf8").replace(/\$$/, "")}`;
}

const rows = [];
const say = (ok, what, how) => {
  rows.push(ok);
  console.log(`  ${ok ? "ok   " : "FIX  "} ${what}${ok || !how ? "" : `\n         ${how}`}`);
};

async function main() {
  const instance = await api("GET", "/instance");
  const live = instance.environment_type !== "development";
  if (fix && live && !liveOk) throw new Error("This is a live instance. Add --live to change it on purpose.");
  const base = frontend();
  console.log(`Sign-in instance: ${instance.environment_type}, at ${base}\n`);

  const settings = await (await fetch(`${base}/v1/environment`)).json();
  const attributes = settings.user_settings?.attributes ?? {};
  const on = (name) => attributes[name]?.enabled === true;
  const required = (name) => on(name) && attributes[name]?.required === true;

  say(required("email_address"), "Email is required to sign up", "Dashboard: User & authentication, Email: on and required.");
  say((attributes.email_address?.verifications ?? []).includes("email_code") && attributes.email_address?.verify_at_sign_up === true, "Email is confirmed at sign-up with a code", "Dashboard: User & authentication, Email: verify at sign-up, by verification code.");
  say(required("password"), "A password is required", "Dashboard: User & authentication, Password: on.");
  // Selestial's forms follow this setting: a number is asked for, and confirmed, only when it is required here.
  say(required("phone_number"), "A phone number is required to sign up", "Dashboard: User & authentication, Phone: on and required. (Left off on purpose on the demo and the sandbox: nobody is asked for one there.)");
  if (on("phone_number")) say((attributes.phone_number?.verifications ?? []).includes("phone_code") && attributes.phone_number?.verify_at_sign_up === true, "The phone number is confirmed at sign-up with a code", "Dashboard: User & authentication, Phone: verify at sign-up, by SMS verification code.");
  say(!required("username"), "A username is not required to sign up", "Dashboard: User & authentication, Username: off. Selestial's form does not ask for one.");
  say(settings.user_settings?.sign_up?.mode !== "restricted" && settings.user_settings?.sign_up?.mode !== "waitlist", "Sign-up is open", "Dashboard: Restrictions, Sign-up mode: public.");

  let organizations = settings.organization_settings ?? {};
  if (organizations.enabled && organizations.force_organization_selection && fix) {
    await api("PATCH", "/instance/organization_settings", { enabled: false });
    organizations = { enabled: false };
    console.log("         turned the service's organizations off");
  }
  say(!(organizations.enabled && organizations.force_organization_selection), "Sessions are not held back by the service's own organizations feature", "Selestial keeps companies in its own record. Dashboard: Organizations: off, or membership optional. (--fix turns it off.)");

  let tokens = await api("GET", "/jwt_templates");
  let token = tokens.find((row) => row.name === RECORD_TOKEN.name);
  if (!token && fix) {
    token = await api("POST", "/jwt_templates", RECORD_TOKEN);
    console.log("         made the record's token template");
  }
  const claims = token?.claims ?? {};
  say(Boolean(token) && claims.aud === "convex" && Boolean(claims.email) && Boolean(claims.email_verified), `The "${RECORD_TOKEN.name}" token template exists and carries the email and its confirmed status`, `Dashboard: JWT templates, new template named "${RECORD_TOKEN.name}" with claims ${JSON.stringify(RECORD_TOKEN.claims)}. (--fix makes it.)`);

  // Optional (docs/foundation/03-authentication.md, Google). The sign-in pages offer Google only when this is on.
  const google = settings.user_settings?.social?.oauth_google;
  const googleOn = google?.enabled === true && google?.authenticatable !== false;
  console.log(`\n  Google sign-in: ${googleOn ? "on, so the sign-in and sign-up pages offer it" : "off, so the pages show email and password only"}.${googleOn && live ? " A live instance needs its own Google OAuth client (Dashboard: SSO connections, Google, use custom credentials)." : ""}`);

  const policy = settings.user_settings?.password_settings ?? {};
  console.log(`\n  Password rules in force: at least ${policy.min_length} characters${policy.disable_hibp === false ? ", breached passwords refused" : ""}. The forms read these; nothing to do.`);
  console.log(`  The record must trust this instance: on the Convex deployment, CLERK_JWT_ISSUER_DOMAIN = ${base}`);

  const app = process.env.APP_ORIGIN ?? "https://app.example.test";
  let branded = 0;
  const set = templates(app);
  for (const template of set) {
    const current = await api("GET", `/templates/email/${template.slug}`);
    if (/SELESTIAL/.test(current.body ?? "") && !/clerk/i.test(current.body ?? "")) branded += 1;
  }
  console.log("");
  say(branded === set.length, `The sign-in emails are Selestial's (${branded} of ${set.length})`, "Run: node scripts/auth-emails.mjs --apply --app-origin <the workspace's address>");

  // SMS (docs/sms/00-architecture.md §4.6): who delivers each of Clerk's SMS templates. A template Clerk lets be
  // switched can be delivered by Selestial through Telnyx (Clerk's sms.created webhook to /webhooks/clerk);
  // one it doesn't stays with Clerk. Switch only after Selestial's code sender is verified and set up.
  if ((smsToSelestial || smsToClerk) && live && !liveOk) throw new Error("This is a live instance. Add --live to change SMS delivery on purpose.");
  const sms = await api("GET", "/templates/sms");
  console.log("\n  SMS templates (who delivers each):");
  for (const template of Array.isArray(sms) ? sms : (sms?.data ?? [])) {
    let byClerk = template.delivered_by_clerk;
    const wanted = smsToSelestial ? false : smsToClerk ? true : null;
    if (wanted !== null && template.can_toggle && byClerk !== wanted) {
      await api("POST", `/templates/sms/${template.slug}/toggle_delivery`, { delivered_by_clerk: wanted });
      byClerk = wanted;
    }
    console.log(`         ${template.slug.padEnd(30)} ${byClerk ? "Clerk" : "Selestial (Telnyx)"}${template.can_toggle ? "" : "   (Clerk doesn't let this one be switched)"}`);
  }
  console.log("         Selestial delivers only with CLERK_WEBHOOK_SECRET and PLATFORM_SMS_CODES_FROM/_PROFILE_ID set on the backend.");

  const failed = rows.filter((ok) => !ok).length;
  console.log(failed === 0 ? "\nReady." : `\n${failed} thing${failed === 1 ? "" : "s"} to fix.`);
  process.exitCode = failed === 0 ? 0 : 1;
}

main().catch((error) => {
  console.error(String(error?.message ?? error));
  process.exit(1);
});
