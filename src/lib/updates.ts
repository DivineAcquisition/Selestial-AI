import { SITE_ORIGIN } from "@/lib/constants";
import { hostMap, hrefFor } from "@/lib/hosts";

/** An updates page's address: on the updates host when it is set (UPDATES_ORIGIN), otherwise under /updates. */
export const updatesUrl = (path: string): string => {
  const map = hostMap(process.env);
  const href = hrefFor(path, map);
  return href.startsWith("/") ? `${map.public ?? SITE_ORIGIN}${href}` : href;
};

/** A link out of the updates pages, on the host that serves it. */
export const updatesLink = (path: string): string => hrefFor(path, hostMap(process.env));
