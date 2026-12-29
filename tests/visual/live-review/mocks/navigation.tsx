/** Stands in for "next/navigation" and "next/link": the review has one page, so every other link says so. */
import { say } from "../store";

const noop = () => undefined;
export const usePathname = () => "/app/agents/dispatch/live-jobs";
const params = new URLSearchParams();
export const useSearchParams = () => params;
export const useParams = () => ({});
export const useRouter = () => ({ push: noop, replace: noop, back: noop, forward: noop, refresh: noop, prefetch: noop });
export const redirect = noop;
export const notFound = noop;
export const useSelectedLayoutSegment = () => null;
export const useSelectedLayoutSegments = () => [];

type Props = Omit<React.AnchorHTMLAttributes<HTMLAnchorElement>, "href"> & { href: unknown; prefetch?: boolean; replace?: boolean; scroll?: boolean; ref?: React.Ref<HTMLAnchorElement> };
export default function Link({ href, prefetch, replace, scroll, onClick, ...props }: Props) {
  void [href, prefetch, replace, scroll];
  return (
    <a
      href="#not-in-this-review"
      {...props}
      onClick={(event) => {
        event.preventDefault();
        onClick?.(event);
        say("That page isn't part of this review.");
      }}
    />
  );
}
