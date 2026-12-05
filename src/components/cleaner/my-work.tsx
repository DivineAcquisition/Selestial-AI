"use client";

/**
 * My Work: a cleaner signed in to their own work (convex/myWork.ts). Offers to answer, today's visits, what is
 * unfinished, evidence asked for, upcoming and past work, and their own time. It grants nothing an office
 * member has: no company screens, no other cleaner's work, no customer's contact details.
 */
import { useConvexAuth, useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { missingSetup, NotSetUp } from "@/components/app/not-set-up";
import { useNow } from "@/components/app/use-now";

import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { Action, Card, Loading, Notice, Page, Problem, problemWords, Row } from "./shell";
import { useMyWorkActions, VisitActionsProvider } from "./visit-actions";
import { VisitView } from "./visit-page";

function useReady() {
  const { isLoading, isAuthenticated } = useConvexAuth();
  return { loading: isLoading, signedIn: isAuthenticated };
}

function SignedOut() {
  return (
    <Page company={null} title="My Work">
      <Notice tone="neutral" title="Sign in to see your work">
        <Link href="/login?next=/work" className="font-semibold text-brand-600">
          Sign in
        </Link>
      </Notice>
    </Page>
  );
}

/** /work: the companies this sign-in works for. One company opens straight away. */
/** Like the office app's gate: without the sign-in and the backend configured, nothing below reads anything. */
export function WorkGate({ children }: { children: React.ReactNode }) {
  if (missingSetup().length > 0) return <NotSetUp title="We’ll be right back" body="My Work isn’t available right now. Please try again in a few minutes." />;
  return <>{children}</>;
}

export function MyWorkIndex() {
  const { loading, signedIn } = useReady();
  const rows = useQuery(api.myWork.companies, signedIn ? {} : "skip");
  const router = useRouter();
  useEffect(() => {
    if (rows && rows.length === 1) router.replace(`/work/${rows[0].companyId}`);
  }, [rows, router]);
  if (loading) return <Loading what="your work" />;
  if (!signedIn) return <SignedOut />;
  if (rows === undefined || rows.length === 1) return <Loading what="your work" />;
  return (
    <Page company={null} title="My Work">
      {rows.length === 0 ? (
        <Notice tone="neutral" title="Nothing is connected yet">
          Open the portal link your company sent you and choose “Use My Work”. You will confirm it is you with a code, then your work shows here.
        </Notice>
      ) : (
        <Card title="Your companies">
          <ul className="flex flex-col divide-y divide-border">
            {rows.map((row) => (
              <li key={row.companyId} className="py-3">
                <Link href={`/work/${row.companyId}`} className="flex items-center justify-between text-sm font-semibold">
                  <span>{row.company}</span>
                  <span className="text-muted-foreground">{row.ended ? "Ended" : "Open →"}</span>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </Page>
  );
}

/** The portal link, from after the "#" (never sent to a server), or from the query for an older address. */
function useConnectToken(fallback: string | null): string | null {
  const [token, setToken] = useState<string | null>(fallback);
  useEffect(() => {
    const found = new URLSearchParams(window.location.hash.slice(1)).get("t");
    // Read once from the address after the page is on screen; the hash is never sent to the server.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (found) setToken(found);
  }, []);
  return token;
}

/** /work/connect#t=…: binds this sign-in to the cleaner whose portal link it is. A real step, never a page load. */
export function MyWorkConnect({ token: fromQuery }: { token: string | null }) {
  const token = useConnectToken(fromQuery);
  const { loading, signedIn } = useReady();
  const connect = useMutation(api.myWork.connect);
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  if (loading) return <Loading what="My Work" />;
  if (!signedIn) {
    return (
      <Page company={null} title="Connect My Work">
        <Notice tone="neutral" title="Sign in or create an account first">
          <Link href={`/login?next=${encodeURIComponent("/work/connect")}${token ? `#t=${encodeURIComponent(token)}` : ""}`} className="font-semibold text-brand-600">
            Sign in
          </Link>
          <p className="mt-1 text-xs">After signing in, open the portal link again and choose “Use My Work”.</p>
        </Notice>
      </Page>
    );
  }
  return (
    <Page company={null} title="Connect My Work">
      <Card>
        <p className="text-sm">This connects your sign-in to your own work with this company: your offers, visits and time. It does not give you access to anything else.</p>
        <p className="text-sm text-muted-foreground">If you haven&apos;t yet, confirm it&apos;s you on your portal page with a code first. Using the same email the company has on file also works.</p>
        <Action
          busy={busy}
          disabled={!token}
          testId="connect"
          onPress={() => {
            setBusy(true);
            setProblem(null);
            connect({ token: token ?? "" })
              .then((result) => router.replace(`/work/${result.companyId}`))
              .catch((error) => setProblem(problemWords(error)))
              .finally(() => setBusy(false));
          }}
        >
          Connect
        </Action>
        <Problem message={problem} />
      </Card>
    </Page>
  );
}

type Home = FunctionReturnType<typeof api.myWork.home>;
type CardRow = Home["today"][number];

function VisitRow({ companyId, row }: { companyId: Id<"companies">; row: CardRow }) {
  const status = row.state === "submitted" ? "Submitted" : row.returned ? "Sent back" : row.checkedIn ? "Checked in" : row.state === "closed" ? "Closed" : "Not started";
  return (
    <li>
      <Link href={`/work/${companyId}/visit/${row.assignmentId}`} className="flex flex-col gap-0.5 py-3" data-testid="visit-row">
        <span className="flex items-center justify-between gap-2 text-sm font-semibold">
          <span>{row.when}</span>
          <span className="shrink-0 rounded-full border border-border px-2 py-0.5 text-xs font-medium">{status}</span>
        </span>
        <span className="text-sm text-muted-foreground">
          {row.serviceType}
          {row.customerFirstName ? ` · ${row.customerFirstName}` : ""}
          {row.street ? ` · ${row.street}, ${row.city}` : ""}
        </span>
        {row.returned ? <span className="text-xs text-amber-700">Office: “{row.returned}”</span> : null}
      </Link>
    </li>
  );
}

function Offer({ companyId, offer }: { companyId: Id<"companies">; offer: Home["offers"][number] }) {
  const answer = useMutation(api.myWork.answer);
  const [busy, setBusy] = useState<"yes" | "no" | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const go = (accept: boolean) => {
    setBusy(accept ? "yes" : "no");
    answer({ companyId, assignmentId: offer.assignmentId, accept })
      .then((out) => setResult(out.status === "accepted" ? "Accepted. It's in Today or Upcoming now." : out.status === "declined" ? "Declined." : out.status === "expired" ? "This offer had already expired." : (out.message ?? "This offer can't be answered now.")))
      .catch((error) => setResult(problemWords(error)))
      .finally(() => setBusy(null));
  };
  return (
    <li className="flex flex-col gap-2 py-3" data-testid="offer">
      <p className="text-sm font-semibold">
        {offer.backup ? "Backup: " : ""}
        {offer.serviceType} · {offer.when}
      </p>
      <p className="text-sm text-muted-foreground">
        {offer.duration} · {offer.area} · {offer.role}
      </p>
      {offer.place?.length ? <p className="text-xs text-muted-foreground">{offer.place.join(" · ")}</p> : null}
      <p className="text-sm">Estimated pay {offer.estimatedPay}. Answer by {offer.respondByWords}.</p>
      <p className="text-xs text-muted-foreground">The street and the way in are shown once you accept.</p>
      {result ? (
        <Notice tone="neutral" title={result} />
      ) : (
        <div className="grid grid-cols-2 gap-2">
          <Action kind="secondary" busy={busy === "no"} onPress={() => go(false)}>
            Decline
          </Action>
          <Action busy={busy === "yes"} onPress={() => go(true)} testId="accept">
            Accept
          </Action>
        </div>
      )}
    </li>
  );
}

const minutesWords = (minutes: number) => (minutes >= 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${minutes} min`);

/** /work/[companyId]: everything on the cleaner's plate in one company. */
export function MyWorkHome({ companyId }: { companyId: Id<"companies"> }) {
  const { loading, signedIn } = useReady();
  const now = useNow();
  const home = useQuery(api.myWork.home, signedIn && now ? { companyId, asOf: now } : "skip");
  if (loading) return <Loading what="your work" />;
  if (!signedIn) return <SignedOut />;
  if (home === undefined) return <Loading what="your work" />;
  return (
    <Page company={home.company} title={`Hi ${home.cleanerFirstName}`}>
      {home.ended ? <Notice tone="neutral" title="This engagement has ended">You can still see your past work and time. Nothing can be changed.</Notice> : null}
      {home.offers.length > 0 ? (
        <Card title={`Offers · ${home.offers.length}`}>
          <ul className="flex flex-col divide-y divide-border">
            {home.offers.map((offer) => (
              <Offer key={offer.assignmentId} companyId={companyId} offer={offer} />
            ))}
          </ul>
        </Card>
      ) : null}
      <Card title="Today">
        {home.today.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing scheduled today.</p>
        ) : (
          <ul className="flex flex-col divide-y divide-border">
            {home.today.map((row) => (
              <VisitRow key={row.assignmentId} companyId={companyId} row={row} />
            ))}
          </ul>
        )}
      </Card>
      {home.unfinished.length > 0 ? (
        <Card title="Unfinished">
          <p className="text-xs text-muted-foreground">Started and not submitted, or sent back by the office.</p>
          <ul className="flex flex-col divide-y divide-border">
            {home.unfinished.map((row) => (
              <VisitRow key={row.assignmentId} companyId={companyId} row={row} />
            ))}
          </ul>
        </Card>
      ) : null}
      {home.requests.length > 0 ? (
        <Card title="Asked for by the office">
          <ul className="flex flex-col divide-y divide-border">
            {home.requests.map((row) => (
              <li key={row.id} className="flex flex-col gap-1 py-3 text-sm">
                <span className="font-semibold">
                  {row.purpose === "missing_evidence" ? "Evidence for a visit" : row.purpose === "statement" ? "Your account of a visit" : "A question about a visit"}
                  {row.when ? ` · ${row.when}` : ""}
                </span>
                <ul className="list-disc pl-5 text-muted-foreground">
                  {row.asks.map((ask) => (
                    <li key={ask}>{ask}</li>
                  ))}
                </ul>
                <span className="text-xs text-muted-foreground">By {row.dueWords}</span>
                {row.assignmentId ? (
                  <Link className="text-sm font-semibold text-brand-600" href={`/work/${companyId}/visit/${row.assignmentId}`}>
                    Add photos on the visit →
                  </Link>
                ) : null}
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
      {home.upcoming.length > 0 ? (
        <Card title="Upcoming">
          <ul className="flex flex-col divide-y divide-border">
            {home.upcoming.map((row) => (
              <VisitRow key={row.assignmentId} companyId={companyId} row={row} />
            ))}
          </ul>
        </Card>
      ) : null}
      {home.time.length > 0 ? (
        <Card title="Your time, last two weeks">
          <p className="text-xs text-muted-foreground">Your time records, not pay. Corrections are decided by the office.</p>
          <ul className="flex flex-col divide-y divide-border">
            {home.time.map((row) => (
              <li key={row.assignmentId} className="flex flex-col gap-1 py-2 text-sm">
                <Link href={`/work/${companyId}/visit/${row.assignmentId}`} className="flex justify-between gap-2">
                  <span>{row.when}</span>
                  <span className="font-medium">{row.open ? "On the clock" : minutesWords(row.netMinutes)}</span>
                </Link>
                {row.flagged ? <span className="text-xs text-amber-700">Check-out missing. Open the visit to fix it.</span> : null}
                {row.corrections.map((c) => (
                  <span key={c.id} className="text-xs text-muted-foreground">
                    Correction: {c.status === "pending" ? "waiting for the office" : c.status}
                    {c.note ? ` (“${c.note}”)` : ""}
                  </span>
                ))}
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
      {home.past.length > 0 ? (
        <Card title="Past work">
          <ul className="flex flex-col divide-y divide-border">
            {home.past.map((row) => (
              <VisitRow key={row.assignmentId} companyId={companyId} row={row} />
            ))}
          </ul>
        </Card>
      ) : null}
    </Page>
  );
}

/** /work/[companyId]/visit/[assignmentId]: the same visit page as the task link, with My Work's actions. */
export function MyWorkVisit({ companyId, assignmentId, view }: { companyId: Id<"companies">; assignmentId: Id<"assignments">; view: "job" | "delay" }) {
  const { loading, signedIn } = useReady();
  const now = useNow();
  const data = useQuery(api.myWork.visit, signedIn && now ? { companyId, assignmentId, asOf: now } : "skip");
  const actions = useMyWorkActions(companyId, assignmentId);
  if (loading) return <Loading what="your visit" />;
  if (!signedIn) return <SignedOut />;
  if (data === undefined) return <Loading what="your visit" />;
  const back = (
    <Link href={`/work/${companyId}`} className="text-sm font-semibold text-brand-600">
      ← My Work
    </Link>
  );
  if (!data.detail && data.past) {
    return (
      <Page company={data.company} title="Past visit">
        {back}
        <Card>
          <Row label="When">{data.past.when}</Row>
          <Row label="Service">{data.past.serviceType}</Row>
          <Row label="Your time">{minutesWords(data.past.time.netMinutes)}</Row>
        </Card>
      </Page>
    );
  }
  return (
    <VisitActionsProvider actions={actions}>
      <VisitView data={data} view={view} back={back} />
    </VisitActionsProvider>
  );
}
