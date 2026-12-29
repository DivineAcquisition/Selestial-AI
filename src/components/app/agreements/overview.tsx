"use client";

/**
 * The front page: what needs this person, most pressing first, each as its own paper with the one thing to press. Everything
 * else is a door under it. Whose turn it is comes from the server (convex/lib/agreements/standing.ts), so a card here and the
 * page it opens say the same.
 */
import { useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";

import { Answer, Choice, IconTile, PRESS, quietLink, RoundPress, TRACE, Who } from "@/components/app/agreements/look";
import { SmallPaper, type Signing } from "@/components/app/agreements/paper";
import { Notice } from "@/components/app/agreements/shared";
import { useCompany } from "@/components/app/company";
import { ArchiveIcon, ChevronRight, FilesIcon, PenIcon, Plus, Search, ShieldCheck, SignatureIcon, Upload } from "@/components/icons";
import { buttonClasses } from "@/components/ui/button-variants";
import { Skeleton } from "@/components/ui/skeleton";
import { callName, howOften, priceOf, sayStanding, withWhom } from "@/lib/app/agreement-words";
import { agreementPath, AGREEMENTS_ROOT } from "@/lib/app/agreements";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";

type Overview = FunctionReturnType<typeof api.companyAgreements.overview>;
export type Card = Overview["you"]["items"][number];

/** Who has signed, for the lines at the foot of a paper: the company first, as on the document. */
export function signingsOf(row: Pick<Card, "signers" | "standing" | "parties" | "workflow">): Signing[] {
  if (row.signers.length)
    return [...row.signers].sort((a, b) => Number(b.role === "company") - Number(a.role === "company")).map((signer) => ({ name: signer.name, state: signer.status === "signed" ? "signed" : signer.status === "bounced" ? "lost" : signer.name === row.standing.who ? "next" : "open" }));
  const signed = row.workflow === "signed";
  return row.parties.slice(0, 2).map((party, index) => ({ name: party.name, state: signed ? "signed" : row.workflow === "approved" && index === 0 ? "next" : "open" }));
}

/** What an agreement is, when it has no "how often": its kind. */
export const kindOf = (row: { money: Card["money"]; typeLabel: string }) => howOften(row.money.frequency) ?? row.typeLabel;

const TILT = [-2.2, 1.6, -1.4, 2] as const;

function Mine({ row, index, today }: { row: Card; index: number; today: string }) {
  const { timezone } = useCompany();
  const said = sayStanding(row.standing, today, timezone);
  const name = withWhom(row);
  const first = index === 0;
  return (
    <li className="min-w-0">
      <Link href={agreementPath(row.id)} className={cn("flex h-full min-w-0 items-center gap-4 rounded-3xl p-3.5 @2xl/main:flex-col @2xl/main:items-stretch @2xl/main:gap-0 @2xl/main:p-4.5", PRESS, first && TRACE)}>
        <span className="hidden min-w-0 items-center gap-2.5 @2xl/main:flex">
          <Who name={name} />
          <span className="min-w-0 truncate text-[0.95rem] font-semibold tracking-[-0.02em] text-strong">{name}</span>
        </span>
        <span className="grid place-items-center @2xl/main:my-5 @2xl/main:flex-1">
          <SmallPaper size="sm" className="@2xl/main:hidden" tilt={TILT[index % TILT.length]} figure={priceOf(row.money)?.figure ?? null} signings={signingsOf(row)} />
          <SmallPaper className="hidden @2xl/main:flex" tilt={TILT[index % TILT.length]} over={kindOf(row)} figure={priceOf(row.money)?.figure ?? null} signings={signingsOf(row)} />
        </span>
        <span className="min-w-0 flex-1 @2xl/main:flex-none">
          <span className="block truncate text-sm text-muted-foreground @2xl/main:hidden">{name}</span>
          <span className={cn("block text-lg leading-tight font-semibold tracking-[-0.035em]", said.bad ? "text-destructive-foreground" : "text-strong")}>{said.say}</span>
          <span className="mt-0.5 block text-sm text-muted-foreground">{said.sub}</span>
        </span>
        <ChevronRight className="size-4 shrink-0 text-brand-300 @2xl/main:hidden" aria-hidden />
        <span aria-hidden className={buttonClasses({ variant: first ? "primary" : "outline", size: "default", className: "mt-4 hidden w-full @2xl/main:inline-flex" })}>
          {said.act}
        </span>
      </Link>
    </li>
  );
}

/** A way in: what is behind it right now. */
function Way({ picture, title, detail, href }: { picture: React.ReactNode; title: string; detail?: string; href: string }) {
  return (
    <Link href={href} className={cn("flex min-h-18 min-w-0 items-center gap-3 rounded-2xl px-3.5 py-3", PRESS)}>
      {picture}
      <span className="min-w-0">
        <span className="block text-[0.95rem] leading-tight font-semibold tracking-[-0.02em] text-strong">{title}</span>
        {detail ? <span className="mt-0.5 block text-sm leading-tight text-muted-foreground">{detail}</span> : null}
      </span>
    </Link>
  );
}

export function AgreementsOverview() {
  const { companyId, timezone } = useCompany();
  const overview = useQuery(api.companyAgreements.overview, { companyId });
  const catalog = useQuery(api.companyAgreements.catalog, { companyId });
  if (!overview)
    return (
      <div aria-busy className="grid gap-5">
        <Skeleton className="h-12 w-60 rounded-xl" />
        <Skeleton className="h-80 rounded-3xl" />
      </div>
    );
  const { you, them, signed, today, canDraft, signing } = overview;
  const setup = !signing.configured || signing.testMode ? <Notice tone="warning">{signing.why}</Notice> : null;
  const start = canDraft ? (
    <Link href={`${AGREEMENTS_ROOT}/new`} className={quietLink()}>
      <Plus aria-hidden />
              <span>
                New<span className="@max-xl/main:sr-only"> agreement</span>
              </span>
    </Link>
  ) : null;

  if (overview.total === 0 && overview.archived === 0)
    return (
      <div className="grid gap-5">
        <Answer over="Agreements" title="No agreements yet." />
        {setup}
        {canDraft ? (
          <div className="grid gap-3 @3xl/main:grid-cols-3">
            <Choice icon={PenIcon} trace title="Start one" detail="Pick who it's for. Your records fill in the rest." href={`${AGREEMENTS_ROOT}/new`} />
            <Choice icon={Upload} title="Bring one in" detail="A PDF, a Word file or a photo you already have" href={`${AGREEMENTS_ROOT}/new?mode=upload`} />
            <Choice icon={FilesIcon} title="Look at the templates" detail="Homes, offices, rentals and your team" href={`${AGREEMENTS_ROOT}/templates`} />
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">When an Owner or Manager starts one, it shows here.</p>
        )}
      </div>
    );

  const shown = you.items.slice(0, 4);
  const more = you.count - shown.length;
  const own = catalog?.templates.filter((template) => template.status !== "archived").length;
  const out = them.items[0];
  return (
    <div className="grid gap-5">
      <Answer
        over="Agreements"
        title={you.count === 0 ? "Nothing needs you." : `${you.count} need${you.count === 1 ? "s" : ""} you.`}
        actions={
          <>
            <RoundPress icon={Search} label="Find an agreement" href={`${AGREEMENTS_ROOT}/all?find=1`} />
            {start}
          </>
        }
      />
      {setup}
      {shown.length ? (
        <ul aria-label="What needs you" className="grid gap-3 @2xl/main:grid-cols-2 @4xl/main:grid-cols-4">
          {shown.map((row, index) => (
            <Mine key={row.id} row={row} index={index} today={today} />
          ))}
        </ul>
      ) : null}
      {more > 0 ? <Choice picture={<IconTile icon={PenIcon} />} title={`${more} more need you`} href={`${AGREEMENTS_ROOT}/all?view=you`} /> : null}
      <nav aria-label="Everything else" className="grid grid-cols-2 gap-3 @3xl/main:grid-cols-4">
        {out ? (
          <Way picture={<Who name={withWhom(out)} className="size-10" />} title={them.count === 1 ? `With ${callName(withWhom(out))}` : `${them.count} with others`} detail={them.count === 1 ? sayStanding(out.standing, today, timezone).sub : `${callName(withWhom(out))} and ${them.count - 1} more`} href={them.count === 1 ? agreementPath(out.id) : `${AGREEMENTS_ROOT}/all?view=them`} />
        ) : (
          <Way picture={<IconTile icon={SignatureIcon} />} title="None out to sign" href={`${AGREEMENTS_ROOT}/awaiting-signatures`} />
        )}
        <Way
          picture={
            signed.items.length ? (
              <span aria-hidden className="flex shrink-0">
                {signed.items.slice(0, 3).map((row, index) => (
                  <Who key={row.id} name={withWhom(row)} className={cn("ring-2 ring-white dark:ring-[#1d1a2a]", index > 0 && "-ml-2")} />
                ))}
              </span>
            ) : (
              <IconTile icon={ShieldCheck} />
            )
          }
          title={`${signed.count} signed`}
          href={`${AGREEMENTS_ROOT}/all?view=signed`}
        />
        <Way picture={<IconTile icon={FilesIcon} />} title={own ? `${own} template${own === 1 ? "" : "s"}` : "Templates"} detail={own ? "of your own" : "to start from"} href={`${AGREEMENTS_ROOT}/templates`} />
        <Way picture={<IconTile icon={ArchiveIcon} />} title={`${overview.archived} put away`} href={`${AGREEMENTS_ROOT}/archive`} />
      </nav>
      {overview.capped ? <Notice tone="warning">This counts the 500 agreements that changed most recently. Find reaches the rest.</Notice> : null}
    </div>
  );
}
