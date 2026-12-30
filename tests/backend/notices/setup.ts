/** Once for the whole run: the backend, this checkout on it, the real website and the office's own screens. */
import { generateKeyPairSync, randomBytes } from "node:crypto";

import buildSite, { SITE_ENV } from "../../booking/build";
import buildScreens from "../../journey/build";
import { deployed, removed, savedBackend, type Saved } from "./container";
import { hosted } from "./target";

/** Monday, March 1, 2027, 10 AM in New York. */
export const START = Date.UTC(2027, 2, 1, 15, 0);

export default async function setup() {
  const keep = process.env.NOTICE_KEEP === "1";
  // The website and the office's screens, only when the browser part runs. Kept between runs with NOTICE_KEEP.
  if (!process.argv.some((one) => one === "days")) {
    if (keep || process.env.NOTICE_BUILT === "1") Object.assign(process.env, { BOOKING_KEEP_BUILD: "1" });
    buildSite();
    await buildScreens();
  }
  // The sandbox is deployed to by hand, by whoever holds it (docs/notifications/02-rollout.md); this only uses it.
  if (hosted) return;
  const found = keep ? savedBackend() : null;
  if (!found) {
    const pair = generateKeyPairSync("ed25519");
    const keys: Omit<Saved, "key"> = {
      // Raw, as Telnyx prints its public key.
      publicKey: Buffer.from(pair.publicKey.export({ format: "jwk" }).x!, "base64url").toString("base64"),
      privateKey: pair.privateKey.export({ format: "pem", type: "pkcs8" }) as string,
      emailSecret: `whsec_${randomBytes(24).toString("base64")}`,
    };
    await deployed(START, settings, keys);
  }
  return () => {
    if (!keep) removed();
  };
}

/** What a deployment that has released the notices is told. No value here belongs to a real account. */
export const settings = (keys: Omit<Saved, "key">): Record<string, string> => ({
  CLERK_JWT_ISSUER_DOMAIN: "none",
  ACTION_LINK_SECRET: "stress-only-secret-for-action-links-0123456789",
  PUBLIC_FORM_SECRET: SITE_ENV.PUBLIC_FORM_SECRET!,
  APP_ORIGIN: "https://app.selestial.test",
  LINK_ORIGIN: SITE_ENV.LINK_ORIGIN!,
  MESSAGING_PROVIDER: "telnyx",
  TELNYX_API_KEY: "KEY-stand-in",
  TELNYX_PUBLIC_KEY: keys.publicKey,
  EMAIL_PROVIDER: "resend",
  RESEND_API_KEY: "re_stand_in",
  RESEND_WEBHOOK_SECRET: keys.emailSecret,
  EMAIL_FROM: "Selestial <notices@mail.selestial.test>",
  COMPANY_EMAIL_FROM: "messages@mail.selestial.test",
  VISIT_NOTICES: "on",
  AGENT_EVENTS_DEFAULT: "off",
});
