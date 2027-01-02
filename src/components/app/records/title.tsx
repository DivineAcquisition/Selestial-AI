/**
 * A page's name and where it sits, the same on every list and schedule (docs/ux/layout-system.md). Both are read from the
 * navigation, and the name never changes. What the page finds today ("5 need you") is said under it.
 */
import Link from "next/link";
import type { ReactNode } from "react";

import { BIG, FOCUS } from "@/components/app/glass";
import { ChevronRight } from "@/components/icons";
import { breadcrumbsFor, type Crumb } from "@/lib/app/navigation-helpers";
import { cn } from "@/lib/utils";

/** The name to show and what leads to it. A page with no entry of its own says its name, and its parent's entry leads to it. */
export function placeOf(path: string, name?: string): { name: string; trail: Crumb[] } {
  const crumbs = breadcrumbsFor(path);
  const own = crumbs.at(-1)?.label ?? "";
  return name && name !== own ? { name, trail: crumbs } : { name: own || (name ?? ""), trail: crumbs.slice(0, -1) };
}

export function Trail({ crumbs }: { crumbs: readonly { label: string; href?: string | null }[] }) {
  if (!crumbs.length) return null;
  return (
    <nav aria-label="Breadcrumb">
      <ol className="flex flex-wrap items-center gap-x-1.5 text-sm font-medium text-muted-foreground">
        {crumbs.map((crumb, index) => (
          <li key={`${crumb.label}-${index}`} className="flex items-center gap-1.5">
            {index > 0 ? <ChevronRight aria-hidden className="size-3" /> : null}
            {crumb.href ? (
              <Link href={crumb.href} className={cn("inline-flex min-h-6 items-center rounded hover:text-strong hover:underline pointer-coarse:-my-3 pointer-coarse:min-h-11", FOCUS)}>
                {crumb.label}
              </Link>
            ) : (
              crumb.label
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}

export function PageTitle({ path, name, says, heading: Title = "h1" }: { path: string; /** Only where the navigation has no name for this page. */ name?: string; /** What it finds right now, in a few words. */ says?: ReactNode; /** h2 where the page already has a title. */ heading?: "h1" | "h2" }) {
  const place = placeOf(path, name);
  return (
    <>
      <Trail crumbs={place.trail} />
      <Title className={BIG}>{place.name}</Title>
      {says ? (
        <p data-page-says className="mt-0.5 text-[0.95rem] leading-snug font-medium text-muted-foreground">
          {says}
        </p>
      ) : null}
    </>
  );
}
