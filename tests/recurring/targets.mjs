/**
 * Where Recurring's tests may run. Only a backend on this machine, in a container made for it. A name is never proof: the shared
 * sandbox's name says sandbox and it passes what reaches it on to production, so no address that leaves this machine is
 * allowed, whatever it is called, and nothing is connected to in order to find out.
 */
const KEYS = /^(CONVEX_DEPLOY_KEY|CONVEX_PROD_|CONVEX_DEV_|CONVEX_DEPLOYMENT|STRIPE_|SQUARE_|TELNYX_|RESEND_|AUTUMN_|OPENROUTER_|ANTHROPIC_API_KEY|VERCEL_|CLERK_)/;

/** Why this target is refused, or null. */
export function refusedTarget(address, env = {}) {
  let url;
  try {
    url = new URL(String(address));
  } catch {
    return "It isn't an address.";
  }
  if (url.protocol !== "http:") return "Only a backend on this machine, and those don't use https.";
  if (!["127.0.0.1", "[::1]"].includes(url.hostname)) return "Only 127.0.0.1. A name, even localhost, can lead somewhere else.";
  if (!url.port || Number(url.port) < 1024) return "Say which port the throwaway backend is on.";
  if (url.username || url.password || url.pathname !== "/" || url.search || url.hash) return "Only the backend's own address, with nothing after it.";
  const held = Object.keys(env).filter((name) => KEYS.test(name) && env[name]);
  return held.length ? `These settings reach something real and must not be here: ${held.sort().join(", ")}.` : null;
}

export function permitted(address, env) {
  const why = refusedTarget(address, env);
  if (why) throw new Error(`Refused: ${why}`);
  return new URL(address).origin;
}

/** This machine's settings with everything that reaches something real left out. */
export const bare = (env = process.env) => Object.fromEntries(Object.entries(env).filter(([name]) => !/^(CONVEX|VERCEL|CLERK|STRIPE|SQUARE|AUTUMN|OPENROUTER|ANTHROPIC|OPENAI|TELNYX|RESEND|NEXT_PUBLIC)/.test(name)));
