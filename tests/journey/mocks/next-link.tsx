/** Stands in for "next/link": a link that moves within the app without reloading the page, as Next.js does. */
type Props = Omit<React.AnchorHTMLAttributes<HTMLAnchorElement>, "href"> & { href: string | { pathname?: string; search?: string; hash?: string }; prefetch?: boolean; replace?: boolean; scroll?: boolean; ref?: React.Ref<HTMLAnchorElement> };

const ROUTER_ONLY = ["prefetch", "scroll"];

export default function Link({ href, replace, onClick, ...props }: Props) {
  const rest = Object.fromEntries(Object.entries(props).filter(([key]) => !ROUTER_ONLY.includes(key))) as Omit<typeof props, "prefetch" | "scroll">;
  const to = typeof href === "string" ? href : `${href.pathname ?? ""}${href.search ?? ""}${href.hash ? `#${href.hash.replace(/^#/, "")}` : ""}`;
  return (
    <a
      href={to}
      {...rest}
      onClick={(event) => {
        onClick?.(event);
        if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || rest.target === "_blank" || !to.startsWith("/")) return;
        event.preventDefault();
        window.history[replace ? "replaceState" : "pushState"](null, "", to);
      }}
    />
  );
}
