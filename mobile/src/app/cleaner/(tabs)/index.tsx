/**
 * Today for a cleaner: the visit they are in, or the next one, or the next offer, from api.myWork.home (the same read
 * as My Work on the web). Requests from the office and what is still unfinished follow. Nothing is computed here.
 */
import { useQuery } from "convex/react";
import { router } from "expo-router";
import { View } from "react-native";

import { TabHeader, TabScreen } from "../../../components/AppHeader";
import { VisitRow } from "../../../components/cleaner";
import { Button, Card, Count, Detail, Empty, Heading, Notice, OfflineBanner, Pill, Row, Skeleton, T } from "../../../components/ui";
import { api, type Id } from "../../../lib/convex";
import { greeting, longDay } from "../../../lib/format";
import { summary } from "../../../lib/offline/rules";
import { useOnline, useQueuedOps } from "../../../lib/offline/useQueue";
import { useCleaner, useMinute } from "../../../lib/session";
import { space } from "../../../lib/theme";
import { openWeb, webAvailable } from "../../../lib/web";

export default function Today() {
  const cleaner = useCleaner();
  const now = useMinute();
  const online = useOnline();
  const companyId = cleaner.companyId as Id<"companies">;
  const home = useQuery(api.myWork.home, { companyId, asOf: now });
  const queued = summary(useQueuedOps({ owner: cleaner.userId, company: cleaner.companyId }));

  const open = home?.today.filter((v) => v.state === "active" && !v.submitted) ?? [];
  const inVisit = open.find((v) => v.checkedIn);
  const next = inVisit ?? open[0];
  const offer = home?.offers[0];

  return (
    <TabScreen>
      <TabHeader title={`${greeting(now, cleaner.timezone)}, ${cleaner.cleanerFirstName}`} lead={longDay(now, cleaner.timezone)} />
      {!online ? <OfflineBanner waiting={queued.waiting} /> : null}
      {queued.attention ? <Notice tone="warning" title={`${queued.attention} saved ${queued.attention === 1 ? "change needs" : "changes need"} you`} body="Open the visit to see what the server said." /> : null}
      {cleaner.ended || home?.ended ? <Notice tone="warning" title="Your work with this company has ended" body="You can still see your past visits and pay." /> : null}

      {home === undefined ? (
        <Skeleton lines={3} />
      ) : next ? (
        <Card>
          <View style={{ gap: space.sm }}>
            <Pill label={inVisit ? "You're on a visit" : "Next visit"} tone={inVisit ? "info" : "neutral"} icon={inVisit ? "play-circle" : "calendar-clear-outline"} />
            <T variant="section">{next.serviceType}</T>
            <View style={{ gap: space.xs }}>
              <Detail icon="time-outline">{next.when}</Detail>
              {next.customerFirstName || next.street || next.city ? <Detail icon="location-outline">{[next.customerFirstName, next.street, next.city].filter(Boolean).join(" · ")}</Detail> : null}
            </View>
          </View>
          <Button title={inVisit ? "Continue visit" : "Open visit"} icon="arrow-forward" onPress={() => router.push(`/cleaner/visit/${next.assignmentId}`)} />
        </Card>
      ) : offer ? (
        <Card>
          <View style={{ gap: space.sm }}>
            <Pill label={`New offer · answer ${offer.respondByWords}`} tone="accent" icon="mail-unread-outline" />
            <T variant="section">{offer.serviceType}</T>
            <View style={{ gap: space.xs }}>
              <Detail icon="time-outline">{[offer.when, offer.duration].filter(Boolean).join(" · ")}</Detail>
              {offer.area ? <Detail icon="location-outline">{offer.area}</Detail> : null}
            </View>
          </View>
          <Button title="See the offer" icon="arrow-forward" onPress={() => router.push("/cleaner/schedule")} />
        </Card>
      ) : (
        <Card>
          <Empty icon="sunny-outline" title="Nothing booked today" body="New offers from the office show up here and in Schedule." />
        </Card>
      )}

      {home && home.offers.length > (next ? 0 : 1) ? (
        <Card list>
          <Row icon="mail-unread-outline" iconTone="accent" title={`${home.offers.length} ${home.offers.length === 1 ? "offer" : "offers"} to answer`} subtitle="Accept or decline in Schedule" right={<Count value={home.offers.length} />} onPress={() => router.push("/cleaner/schedule")} accessibilityLabel={`${home.offers.length} offers to answer. Opens Schedule`} />
        </Card>
      ) : null}

      {home && home.today.length > 0 ? (
        <>
          <Heading>Today</Heading>
          <Card list>
            {home.today.map((v) => (
              <VisitRow key={v.assignmentId} visit={v} />
            ))}
          </Card>
        </>
      ) : null}

      {home && home.requests.length > 0 ? (
        <>
          <Heading count={home.requests.length}>The office asked</Heading>
          <Card list>
            {home.requests.map((r) => (
              <Row
                key={r.id}
                icon="help-circle-outline"
                title={r.asks[0] ?? "A question about your work"}
                subtitle={[r.asks.slice(1).join("\n") || null, r.when, `Due ${r.dueWords}`].filter(Boolean).join("\n")}
                onPress={r.assignmentId ? () => router.push(`/cleaner/visit/${r.assignmentId}`) : webAvailable() ? () => void openWeb(`/work/${cleaner.companyId}`) : undefined}
              />
            ))}
          </Card>
        </>
      ) : null}

      {home && home.unfinished.length > 0 ? (
        <>
          <Heading>Still to finish</Heading>
          <Card list>
            {home.unfinished.map((v) => (
              <VisitRow key={v.assignmentId} visit={v} />
            ))}
          </Card>
        </>
      ) : null}
    </TabScreen>
  );
}
