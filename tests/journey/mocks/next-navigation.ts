/** The interaction harness's "next/navigation" (the page's own address), with a redirect a page can really make. */
export { useParams, usePathname, useRouter, useSearchParams, notFound } from "../../interaction/mocks/next-navigation";

export class Redirect extends Error {
  constructor(readonly href: string) {
    super(`redirect to ${href}`);
  }
}
export function redirect(href: string): never {
  throw new Redirect(href);
}
export const permanentRedirect = redirect;
export const useSelectedLayoutSegment = () => null;
export const useSelectedLayoutSegments = () => [];
