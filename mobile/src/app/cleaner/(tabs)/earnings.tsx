/**
 * Earnings: the cleaner's own statement (api.myWork.earnings, the same calculation as their statement link). An
 * estimate is not earned, and a finished visit is not a paid one: "Paid" appears only when the company's payment
 * record says so.
 */
import { useQuery } from "convex/react";
import { View } from "react-native";

import { TabHeader, TabScreen } from "../../../components/AppHeader";
import { Band, Card, Empty, Figure, Heading, Notice, Pill, Row, Segments, Skeleton, T, type Tone } from "../../../components/ui";
import { api, type Id } from "../../../lib/convex";
import { money, shortDate } from "../../../lib/format";
import { useCleaner, useMinute } from "../../../lib/session";
import { space } from "../../../lib/theme";

const STATE_TONE: Record<string, Tone> = { "Being reviewed": "info", "Approved, not paid yet": "warning", "Payment started, not confirmed": "info", Paid: "success", "Set aside": "neutral" };

export default function Earnings() {
  const cleaner = useCleaner();
  const now = useMinute();
  const data = useQuery(api.myWork.earnings, { companyId: cleaner.companyId as Id<"companies">, asOf: now });

  return (
    <TabScreen>
      <TabHeader title="Earnings" lead={data ? `${shortDate(data.from)} – ${shortDate(data.to)}` : null} />
      {data === undefined ? (
        <Skeleton lines={4} />
      ) : (
        <>
          <Card>
            <Figure icon="wallet-outline" label="Earned in this period" value={money(data.totals.earnedCents)} detail="Pay, tips and adjustments the company recorded for your visits." />
            <Segments
              items={[
                { label: "Paid", value: money(data.totals.paidCents) },
                { label: "On the way", value: money(data.totals.onTheWayCents) },
                { label: "Approved, unpaid", value: money(data.totals.approvedUnpaidCents) },
              ]}
            />
          </Card>
          {data.employee ? <Notice title="You're paid through payroll" body="Amounts here are what the company recorded for each visit; your payslip is the final word." /> : null}

          {data.estimates.length > 0 ? (
            <>
              <Heading>Coming up (estimates)</Heading>
              <Card list>
                {data.estimates.map((e) => (
                  <Row key={e.assignmentId} icon="calendar-outline" title={e.serviceType} subtitle={e.when} right={<T variant="bodyStrong" style={{ fontVariant: ["tabular-nums"] }}>{e.estimatedPay}</T>} />
                ))}
                <View style={{ paddingHorizontal: space.lg, paddingVertical: space.md }}>
                  <Band icon="information-circle-outline">
                    <T variant="support" muted>
                      Estimates are what the office stated for these visits. They are not earned until the work is reviewed.
                    </T>
                  </Band>
                </View>
              </Card>
            </>
          ) : null}

          <Heading>Visits</Heading>
          <Card list={data.jobs.length > 0}>
            {data.jobs.length === 0 ? (
              <Empty icon="wallet-outline" title="Nothing in this period yet" body={`Reviewed visits from the last ${data.windowDays} days show here.`} />
            ) : (
              data.jobs.map((j) => (
                <Row
                  key={j.id}
                  icon={j.paid ? "checkmark-circle-outline" : "ellipse-outline"}
                  title={`${j.date} · ${j.service}`}
                  subtitle={[j.town, j.basis, j.hours ? `${j.hours}${j.hoursNote ? ` (${j.hoursNote})` : ""}` : null, j.tipCents ? `Tip ${money(j.tipCents)}` : null, ...j.adjustments.map((a) => `${money(a.cents)} ${a.reason}`)].filter(Boolean).join(" · ")}
                  right={
                    <View style={{ alignItems: "flex-end", gap: 4 }}>
                      <T variant="bodyStrong" style={{ fontVariant: ["tabular-nums"] }}>
                        {money(j.totalCents)}
                      </T>
                      <Pill label={j.state} tone={STATE_TONE[j.state] ?? "neutral"} />
                    </View>
                  }
                />
              ))
            )}
          </Card>

          {data.payments.length > 0 ? (
            <>
              <Heading>Payments</Heading>
              <Card list>
                {data.payments.map((p) => (
                  <Row key={p.id} icon="cash-outline" title={`${money(p.amountCents)} · ${p.method}`} subtitle={`${p.on} · ${p.jobs} ${p.jobs === 1 ? "visit" : "visits"} · ${p.status}`} />
                ))}
              </Card>
            </>
          ) : null}
        </>
      )}
    </TabScreen>
  );
}
