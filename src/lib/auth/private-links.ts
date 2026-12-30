import { isAuthPath } from "./routes";

const PRIVATE_PATH = /^\/(?:[gnp]\/unsubscribe|c|oauth|demo(?:\/confirm(?:ed|ation)?)?)(?:\/|$)/;
const PRIVATE_PARAMS = ["claim", "support", "payment_intent_client_secret", "setup_intent_client_secret", "token", "code", "ticket"];

/** Applies even when the requested link sends someone on to another host or to sign-in. */
export function protectPrivateLink({ pathname, searchParams }: Pick<URL, "pathname" | "searchParams">, response: Response) {
  if (isAuthPath(pathname) || PRIVATE_PATH.test(pathname) || PRIVATE_PARAMS.some((key) => searchParams.has(key))) {
    response.headers.set("cache-control", "private, no-store");
    response.headers.set("referrer-policy", "no-referrer");
    response.headers.set("x-robots-tag", "noindex, nofollow");
  }
  return response;
}
