/**
 * Jobs: one day of visits from the same Live Jobs read as the web (api.fieldOps.day), with the coverage, execution and
 * review state the server reports. Filters from the Home card use the exact visit ids behind its numbers.
 */
import { useQuery } from "convex/react";
import { router, useLocalSearchParams } from "expo-router";
import { useMemo, useState } from "react";
import { ScrollView, View } from "react-native";

import { TabHeader, TabScreen } from "../../../components/AppHeader";
import { Card, Chip, Empty, Pill, Row, Skeleton } from "../../../components/ui";
import { api, type Id } from "../../../lib/convex";
import { addDays, day as dayWords, startOfDay, timeRange } from "../../../lib/format";
import { useMinute, useOffice } from "../../../lib/session";
import { space } from "../../../lib/theme";
import { ASSIGNMENT_WORDS, EXECUTION_WORDS, words } from "../../../lib/visitWords";

const FILTERS = [
  { id: "all", label: "All" },
  { id: "next", label: "Next" },
  { id: "active", label: "Active" },
  { id: "done", label: "Done" },
  { id: "unstaffed", label: "Not covered" },
  { id: "attention", label: "Needs attention" },
] as const;
type Filter = (typeof FILTERS)[number]["id"];

export default function Jobs() {
  const office = useOffice();
  const now = useMinute();
  const params = useLocalSearchParams<{ filter?: string }>();
  const tz = office.timezone;
  const today = startOfDay(now, tz);
  const days = useMemo(() => Array.from({ length: 8 }, (_, i) => addDays(today, i - 1, tz)), [today, tz]);
  const [selected, setSelected] = useState(today);
  const [filter, setFilter] = useState<Filter>((FILTERS.find((f) => f.id === params.filter)?.id ?? "all") as Filter);
  const companyId = office.companyId as Id<"companies">;
  const from = selected;
  const to = addDays(selected, 1, tz);
  const data = useQuery(api.fieldOps.day, { companyId, from, to });
  const home = useQuery(api.mobile.ownerHome, selected === today ? { companyId, asOf: now } : "skip");

  const visits = useMemo(() => {
    const rows = (data?.visits ?? []).slice().sort((a, b) => a.startsAt - b.startsAt);
    if (filter === "all") return rows;
    if (filter === "attention") return rows.filter((v) => v.field.attention.length > 0);
    if (home && selected === today) {
      const ids = new Set<string>(home.book.ids[filter]);
      return rows.filter((v) => ids.has(v.jobId));
    }
    return rows.filter((v) => {
      const execution = v.field.dims.execution;
      if (filter === "done") return execution === "submitted" || execution === "completed";
      if (filter === "active") return execution === "in_progress";
      if (filter === "next") return execution === "scheduled";
      return v.field.dims.assignment !== "accepted" && !v.cancelled;
    });
  }, [data, filter, home, selected, today]);

  return (
    <TabScreen>
      <TabHeader title="Jobs" lead={data ? `${data.visits.length} ${data.visits.length === 1 ? "visit" : "visits"} · ${selected === today ? "today" : dayWords(selected, tz)}` : null} />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -space.lg }} contentContainerStyle={{ gap: space.sm, paddingHorizontal: space.lg }}>
        {days.map((d) => (
          <Chip key={d} label={d === today ? "Today" : dayWords(d, tz)} selected={d === selected} onPress={() => setSelected(d)} />
        ))}
      </ScrollView>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -space.lg, marginTop: -space.sm }} contentContainerStyle={{ gap: space.sm, paddingHorizontal: space.lg }}>
        {FILTERS.map((f) => (
          <Chip key={f.id} label={f.label} selected={f.id === filter} onPress={() => setFilter(f.id)} />
        ))}
      </ScrollView>
      {data === undefined ? (
        <Skeleton lines={4} />
      ) : visits.length === 0 ? (
        <Card>
          <Empty icon="calendar-clear-outline" title={filter === "all" ? "No visits this day" : "No visits match"} body={filter === "all" ? "Visits booked for this day show up here." : "Try another filter."} />
        </Card>
      ) : (
        <Card list>
          {visits.map((v) => {
            const [assignment, aTone] = words(ASSIGNMENT_WORDS, v.field.dims.assignment);
            const [execution, eTone] = words(EXECUTION_WORDS, v.field.dims.execution);
            const crew = v.crew.map((c) => c.name).join(", ");
            return (
              <Row
                key={v.jobId}
                title={`${timeRange(v.startsAt, v.endsAt, tz)} · ${v.customer ?? "Customer"}`}
                subtitle={[v.serviceType, v.field.street ?? v.city, crew || null].filter(Boolean).join(" · ")}
                onPress={() => router.push(`/office/job/${v.jobId}`)}
                right={
                  <View style={{ gap: 4, alignItems: "flex-end" }}>
                    {v.cancelled ? <Pill label="Cancelled" /> : <Pill label={v.field.dims.execution === "scheduled" ? assignment : execution} tone={v.field.dims.execution === "scheduled" ? aTone : eTone} />}
                    {v.field.attention.length ? <Pill label={`${v.field.attention.length} to look at`} tone="warning" /> : null}
                  </View>
                }
              />
            );
          })}
        </Card>
      )}
    </TabScreen>
  );
}
