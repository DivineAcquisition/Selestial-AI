/** Stands in for "next/navigation" in the interaction harness: the address is the page's own, moved with the History API. */
export function usePathname() {
  return window.location.pathname;
}
export function useSearchParams() {
  return new URLSearchParams(window.location.search);
}
export function useParams() {
  return {};
}
export function useRouter() {
  return {
    push: (href: string) => window.history.pushState(null, "", href),
    replace: (href: string) => window.history.replaceState(null, "", href),
    back: () => window.history.back(),
    forward: () => window.history.forward(),
    refresh: () => undefined,
    prefetch: () => undefined,
  };
}
export function redirect(href: string): never {
  throw new Error(`redirect to ${href}`);
}
export function notFound(): never {
  throw new Error("not found");
}
