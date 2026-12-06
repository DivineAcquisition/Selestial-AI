/** Stands in for "next/link" in the interaction harness: a plain link. */
type Props = Omit<React.AnchorHTMLAttributes<HTMLAnchorElement>, "href"> & { href: string | { pathname?: string; hash?: string }; prefetch?: boolean; replace?: boolean; scroll?: boolean };

const ROUTER_ONLY = ["prefetch", "replace", "scroll"];

export default function Link({ href, ...props }: Props) {
  const to = typeof href === "string" ? href : `${href.pathname ?? ""}${href.hash ? `#${href.hash}` : ""}`;
  const rest = Object.fromEntries(Object.entries(props).filter(([key]) => !ROUTER_ONLY.includes(key)));
  return <a href={to} {...rest} />;
}
