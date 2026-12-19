/**
 * Today for a cleaner: the visit they are in, or the next one, or the next offer, from api.myWork.home (the same read
 * as My Work on the web). Requests from the office and what is still unfinished follow. Nothing is computed here.
 */
import { useQuery } from "convex/react";
import { router } from "expo-router";
import { View } from "react-native";

import { AppHeader, CompanyLine } from "../../../components/AppHeader";
import { VisitRow } from "../../../components/cleaner";
import { Button, Card, Empty, Heading, HeroCard, Notice, OfflineBanner, Row, Screen, Skeleton, T } from "../../../components/ui";
import { api, type Id } from "../../../lib/convex";
import { greeting, longDay } from "../../../lib/format";
import { summary } from "../../../lib/offline/rules";
import { useOnline, useQueuedOps } from "../../../lib/offline/useQueue";
import { useCleaner, useMinute } from "../../../lib/session";
import { space, useTheme } from "../../../lib/theme";
import { openWeb, webAvailable } from "../../../lib/web";

export default function Today() {
  const cleaner = useCleaner();
  const theme = useTheme();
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
    <Screen>
      <AppHeader />
      <View style={{ gap: space.xs }}>
        <T variant="display" accessibilityRole="header">
          {greeting(now, cleaner.timezone)}, {cleaner.cleanerFirstName}
        </T>
        <T muted>{longDay(now, cleaner.timezone)}</T>
        <CompanyLine />
      </View>
      {!online ? <OfflineBanner waiting={queued.waiting} /> : null}
      {queued.attention ? <Notice tone="warning" title={`${queued.attention} saved ${queued.attention === 1 ? "change needs" : "changes need"} you`} body="Open the visit to see what the server said." /> : null}
      {cleaner.ended || home?.ended ? <Notice tone="warning" title="Your work with this company has ended" body="You can still see your past visits and pay." /> : null}

      {home === undefined ? (
        <Skeleton lines={3} />
      ) : next ? (
        <HeroCard>
          <View style={{ gap: space.sm }}>
            <T variant="metaStrong" color={theme.color.textOnAccent}>
              {inVisit ? "You're on a visit" : "Next visit"}
            </T>
            <T variant="title" color={theme.color.textOnAccent}>
              {next.serviceType}
            </T>
            <T color={theme.color.textOnAccent}>{[next.when, next.customerFirstName, next.street, next.city].filter(Boolean).join(" · ")}</T>
            <Button title={inVisit ? "Continue visit" : "Open visit"} variant="secondary" icon="arrow-forward" onPress={() => router.push(`/cleaner/visit/${next.assignmentId}`)} />
          </View>
        </HeroCard>
      ) : offer ? (
        <HeroCard>
          <View style={{ gap: space.sm }}>
            <T variant="metaStrong" color={theme.color.textOnAccent}>
              New offer · answer {offer.respondByWords}
            </T>
            <T variant="title" color={theme.color.textOnAccent}>
              {offer.serviceType}
            </T>
            <T color={theme.color.textOnAccent}>{[offer.when, offer.duration, offer.area].filter(Boolean).join(" · ")}</T>
            <Button title="See the offer" variant="secondary" icon="arrow-forward" onPress={() => router.push("/cleaner/schedule")} />
          </View>
        </HeroCard>
      ) : (
        <Card>
          <Empty icon="sunny-outline" title="Nothing booked today" body="New offers from the office show up here and in Schedule." />
        </Card>
      )}

      {home && home.offers.length > (next ? 0 : 1) ? (
        <Card onPress={() => router.push("/cleaner/schedule")} accessibilityLabel={`${home.offers.length} offers to answer`}>
          <Row icon="mail-unread-outline" title={`${home.offers.length} ${home.offers.length === 1 ? "offer" : "offers"} to answer`} subtitle="Accept or decline in Schedule" />
        </Card>
      ) : null}

      {home && home.today.length > 0 ? (
        <>
          <Heading>Today</Heading>
          <Card>
            {home.today.map((v) => (
              <VisitRow key={v.assignmentId} visit={v} />
            ))}
          </Card>
        </>
      ) : null}

      {home && home.requests.length > 0 ? (
        <>
          <Heading>The office asked</Heading>
          <Card>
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
          <Card>
            {home.unfinished.map((v) => (
              <VisitRow key={v.assignmentId} visit={v} />
            ))}
          </Card>
        </>
      ) : null}
    </Screen>
  );
}
