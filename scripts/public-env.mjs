/**
 * Public settings the website accepts under a plain name too, such as GOOGLE_CLIENT_ID for
 * NEXT_PUBLIC_GOOGLE_CLIENT_ID. The NEXT_PUBLIC_ name wins when both are set; the plain name is used only when
 * the NEXT_PUBLIC_ one is missing.
 *
 * Every value here is copied into the browser's code, so only values that are public by nature are listed,
 * and each must look like what it claims to be. A secret saved under one of these names by mistake (a Clerk
 * secret key under CLERK_PUBLISHABLE_KEY, say) is refused and never reaches a browser. Secrets have no plain
 * alias and never will: GOOGLE_CLIENT_SECRET, GOOGLE_MAPS_SERVER_KEY, CLERK_SECRET_KEY and the like are not here.
 *
 * Applied by next.config.ts (every build and `next dev`). docs/foundation/08-configuration.md lists them.
 */

const HTTPS_ORIGIN = /^https:\/\/[a-z0-9.-]+(?::\d+)?\/?$/i;
const GOOGLE_BROWSER_KEY = /^AIza[0-9A-Za-z_-]{35}$/;

/** @type {readonly { name: string; from: readonly string[]; shape: RegExp }[]} */
export const PUBLIC_ALIASES = [
  { name: "NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY", from: ["CLERK_PUBLISHABLE_KEY"], shape: /^pk_(?:live|test)_[A-Za-z0-9+/=_-]+$/ },
  { name: "NEXT_PUBLIC_SITE_ORIGIN", from: ["SITE_ORIGIN"], shape: HTTPS_ORIGIN },
  { name: "NEXT_PUBLIC_GOOGLE_CLIENT_ID", from: ["GOOGLE_CLIENT_ID"], shape: /^[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com$/ },
  { name: "NEXT_PUBLIC_GOOGLE_PICKER_API_KEY", from: ["GOOGLE_PICKER_API_KEY", "GOOGLE_PICKER_API"], shape: GOOGLE_BROWSER_KEY },
  { name: "NEXT_PUBLIC_GOOGLE_CLOUD_PROJECT_NUMBER", from: ["GOOGLE_CLOUD_PROJECT_NUMBER"], shape: /^[0-9]{6,20}$/ },
  { name: "NEXT_PUBLIC_GOOGLE_MAPS_API_KEY", from: ["GOOGLE_MAPS_API_KEY"], shape: GOOGLE_BROWSER_KEY },
  { name: "NEXT_PUBLIC_META_PIXEL_ID", from: ["META_PIXEL_ID"], shape: /^[0-9]{10,20}$/ },
  { name: "NEXT_PUBLIC_GA4_ID", from: ["GA4_ID"], shape: /^G-[A-Z0-9]{4,20}$/ },
  { name: "NEXT_PUBLIC_GOOGLE_ADS_ID", from: ["GOOGLE_ADS_ID"], shape: /^AW-[0-9]{6,15}$/ },
  { name: "NEXT_PUBLIC_VERCEL_ANALYTICS", from: ["VERCEL_ANALYTICS"], shape: /^1$/ },
  { name: "NEXT_PUBLIC_ATTRIBUTION_COOKIE", from: ["ATTRIBUTION_COOKIE"], shape: /^1$/ },
  // Crisp's id for Selestial's inbox. It is in the page of every site that uses Crisp; Crisp's API keys are not this shape.
  { name: "NEXT_PUBLIC_CRISP_WEBSITE_ID", from: ["CRISP_WEBSITE_ID"], shape: /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i },
  // Turnstile's site key. Site keys are short; a secret key (30 characters or more) is refused here.
  { name: "NEXT_PUBLIC_TURNSTILE_SITE_KEY", from: ["TURNSTILE_SITE_KEY"], shape: /^[0-3]x[0-9A-Za-z_-]{18,26}$/ },
];

/**
 * Fills each missing NEXT_PUBLIC_ setting from its plain name, in `env` itself, and returns what it filled
 * (for next.config.ts's `env`, which builds them into the code) and the plain names it refused (names only,
 * never values).
 *
 * @param {Record<string, string | undefined>} env
 * @returns {{ filled: Record<string, string>; refused: string[] }}
 */
export function fillPublicSettings(env) {
  /** @type {Record<string, string>} */
  const filled = {};
  /** @type {string[]} */
  const refused = [];
  for (const alias of PUBLIC_ALIASES) {
    if (env[alias.name]?.trim()) continue;
    for (const source of alias.from) {
      const value = env[source]?.trim();
      if (!value) continue;
      if (!alias.shape.test(value)) {
        refused.push(source);
        continue;
      }
      env[alias.name] = value;
      filled[alias.name] = value;
      break;
    }
  }
  return { filled, refused };
}
