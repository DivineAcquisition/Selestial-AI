/**
 * Owner Home: today in the company's own day. The first card is the day's booked value (api.mobile.ownerHome, the
 * measure in convex/lib/metrics/dayBook.ts) and its visits as Done / Active / Next; "Needs you" is the same decision
 * list as the web; agent activity is what the agents recorded doing. Nothing here is computed on the phone.
 */
import { useQuery } from "convex/react";
import { router } from "expo-router";

import { TabHeader, TabScreen } from "../../../components/AppHeader";
import { Button, Card, Divider, Empty, Figure, Heading, Notice, Row, Segments, Skeleton, T } from "../../../components/ui";
import { api, type Id } from "../../../lib/convex";
import { greeting, longDay, money, relative } from "../../../lib/format";
import { useMinute, useOffice } from "../../../lib/session";
import { openRef } from "../../../lib/refs";
import { openWeb, webAvailable } from "../../../lib/web";

export default function OwnerHome() {
  const office = useOffice();
  const now = useMinute();
  const companyId = office.companyId as Id<"companies">;
  const home = useQuery(api.mobile.ownerHome, { companyId, asOf: now });
  const decisions = useQuery(api.overview.decisions, { companyId, asOf: now });

  const openJobs = (filter: "done" | "active" | "next" | "unstaffed") => router.push({ pathname: "/office/jobs", params: { filter } });
  const visits = home ? (home.book.visits === 1 ? "1 visit" : `${home.book.visits} visits`) : "";

  return (
    <TabScreen>
      <TabHeader title={`${greeting(now, office.timezone)}${home?.memberFirstName ? `, ${home.memberFirstName}` : ""}`} lead={longDay(now, office.timezone)} />
      {office.closing ? <Notice tone="warning" title="This company is closing" body="Records are read-only while it closes." /> : null}
      {office.locked ? <Notice tone="warning" title="Billing needs attention" body="The Owner can fix this in Plan & Usage on the web." /> : null}

      {home === undefined ? (
        <Skeleton lines={2} />
      ) : (
        <Card>
          <Figure
            icon="cash-outline"
            label="Booked today"
            value={home.book.value.state === "restricted" ? "Not shown for your access" : money(home.book.value.cents)}
            size={home.book.value.state === "restricted" ? "figure" : "display"}
            detail={`${visits}${home.book.awaitingReview ? ` · ${home.book.awaitingReview} awaiting review` : ""}`}
          />
          <Segments
            items={[
              { label: "Done", value: home.book.done, onPress: () => openJobs("done") },
              { label: "Active", value: home.book.active, onPress: () => openJobs("active") },
              { label: "Next", value: home.book.next, onPress: () => openJobs("next") },
            ]}
          />
          {home.book.value.note ? (
            <>
              <Divider />
              <T variant="support" faint>
                {home.book.value.note}
              </T>
            </>
          ) : null}
        </Card>
      )}
      {home && home.book.unstaffed > 0 ? <Notice tone="warning" title={home.book.unstaffed === 1 ? "1 visit today isn't covered yet" : `${home.book.unstaffed} visits today aren't covered yet`} action={<Button title="See them" compact variant="outline" onPress={() => openJobs("unstaffed")} />} /> : null}

      <Heading count={decisions?.length} action={decisions && decisions.length > 3 && webAvailable() ? <Button title="See all" variant="ghost" compact onPress={() => void openWeb("/app/decisions")} /> : undefined}>Needs you</Heading>
      {decisions === undefined ? (
        <Skeleton lines={1} />
      ) : decisions.length === 0 ? (
        <Card>
          <Empty icon="checkmark-done-outline" title="Nothing waiting on you" body="Decisions the agents need from you show up here." />
        </Card>
      ) : (
        <Card list>
          {decisions.slice(0, 3).map((decision) => (
            <Row key={`${decision.ref.kind}:${decision.ref.id}`} icon="hand-left-outline" iconTone="accent" title={decision.title} subtitle={`${decision.agentName} · ${decision.situation}`} meta={relative(decision.deadline, now)} onPress={() => openRef(decision.ref)} />
          ))}
        </Card>
      )}

      {home?.activity ? (
        <>
          <Heading>Agent activity</Heading>
          {home.activity.length === 0 ? (
            <Card>
              <Empty icon="sparkles-outline" title="No agent activity yet" body="What your agents do appears here as they work." />
            </Card>
          ) : (
            <Card list>
              {home.activity.map((row) => (
                <Row key={row.id} icon="sparkles-outline" iconTone="accent" title={row.actor} subtitle={row.text} meta={relative(row.at, now)} onPress={row.ref ? () => openRef(row.ref) : undefined} />
              ))}
            </Card>
          )}
        </>
      ) : null}
    </TabScreen>
  );
}
