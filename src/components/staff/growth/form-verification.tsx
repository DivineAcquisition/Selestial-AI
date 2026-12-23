"use client";

/**
 * Staff › Growth › Search, "Form checks (Turnstile)": which public forms are checked, whether the check really works,
 * and what it would refuse (docs/website/03-cloudflare-rollout.md §4.4). The settings come from the website's server
 * and the numbers from the backend's daily counts, so a deployment that never recorded a check says so.
 */
import { useQuery } from "convex/react";
import { useEffect, useState } from "react";

import { readVerificationSettings } from "@/app/(product)/staff/growth/search/actions";
import { Panel } from "@/components/app/shell";
import { formatWhen } from "@/components/staff/ui";
import { Badge } from "@/components/ui/badge";
import type { VerificationSettings } from "@/lib/turnstile/server";

import { api } from "../../../../convex/_generated/api";

type Overview = NonNullable<ReturnType<typeof useQuery<typeof api.formVerification.overview>>>;
type FormNumbers = Overview["forms"][number];

const FORM_WORDS: Record<FormNumbers["form"], string> = { waitlist: "Expand and Enterprise waitlists", early_access: "Operations assessment (no page shows it)", texts: "Text sign-up pages", founding_claim: "Founding claim" };
const MODE_WORDS = {
  off: { label: "Off", tone: "outline" },
  observe: { label: "Observing, refuses nobody", tone: "info" },
  enforce: { label: "Enforcing", tone: "success" },
  misconfigured: { label: "Set up wrongly", tone: "error" },
} as const;
const OUTCOME_WORDS = { passed: "passed", missing: "no token", rejected: "failed", expired: "expired or reused", unavailable: "Cloudflare trouble", skipped: "not checked" } as const;
const BUSINESS_WORDS = { saved: "saved", updated: "updated an earlier one", invalid: "refused by the form’s own rules", limited: "rate limited", not_saved: "failed to save", not_submitted: "refused by the check", trapped: "automation" } as const;
const REASON_WARNINGS: Partial<Record<string, string>> = {
  secret_rejected: "Cloudflare refused the secret key",
  bad_request: "Cloudflare refused our request",
  misconfigured: "the settings were incomplete",
  wrong_host: "the token came from another host",
  wrong_action: "the token was made for another form",
};

const number = (value: number) => value.toLocaleString("en-US");
const listed = <K extends string>(words: Record<K, string>, counts: Partial<Record<K, number>>) =>
  (Object.keys(words) as K[])
    .filter((key) => counts[key])
    .map((key) => `${number(counts[key]!)} ${words[key]}`)
    .join(" · ");

/** The share of saved submissions enforce would have refused, always with the counts it came from. */
export function refusalWords(observed: FormNumbers["observed"]): string {
  if (!observed.saved) return "Nothing saved while observing yet.";
  const percent = Math.round((observed.wouldRefuse / observed.saved) * 100);
  return `Enforcing would have refused ${number(observed.wouldRefuse)} of ${number(observed.saved)} saved while observing (${percent}%)${observed.saved < 30 ? ". Too few to judge by" : ""}.`;
}

function Row({ settings, numbers, form }: { form: FormNumbers["form"]; settings: VerificationSettings["forms"][number] | null; numbers: FormNumbers | null }) {
  const mode = settings ? MODE_WORDS[settings.mode] : null;
  const warnings = Object.entries(numbers?.reasons ?? {}).filter(([reason]) => REASON_WARNINGS[reason]);
  return (
    <li className="grid gap-1.5 px-4 py-3 text-sm sm:px-5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium text-strong">{FORM_WORDS[form]}</span>
        {mode ? <Badge variant={mode.tone}>{mode.label}</Badge> : null}
        {settings?.hosts.length ? <span className="text-xs text-muted-foreground">{settings.hosts.join(", ")}</span> : null}
      </div>
      {!numbers ? (
        <p className="text-muted-foreground">No verification data yet.</p>
      ) : (
        <>
          <p className="text-muted-foreground">
            {numbers.lastPassed ? `Last passed check ${formatWhen(numbers.lastPassed.at)} on ${numbers.lastPassed.host} (site ${numbers.lastPassed.deployment}).` : "No check has passed yet, so the keys are unproven."}
            {numbers.last ? ` Last submission ${formatWhen(numbers.last.at)}.` : ""}
          </p>
          <p>
            <span className="font-medium text-strong tabular-nums">{number(numbers.submissions)}</span> {numbers.submissions === 1 ? "submission" : "submissions"}
            {numbers.submissions ? `: ${listed(OUTCOME_WORDS, numbers.outcomes)}` : ""}
          </p>
          {numbers.submissions ? <p className="text-muted-foreground">What became of them: {listed(BUSINESS_WORDS, numbers.business)}</p> : null}
          <p className="text-muted-foreground">
            {refusalWords(numbers.observed)} Saved in the last 7 days: {number(numbers.savedThisWeek)}; the 7 before: {number(numbers.savedWeekBefore)}.
          </p>
          {numbers.tests || numbers.automation ? (
            <p className="text-xs text-muted-foreground">
              Kept out of the numbers above: {number(numbers.tests)} labelled Selestial tests, {number(numbers.automation)} that filled in the hidden field.
            </p>
          ) : null}
          {warnings.length ? (
            <p className="text-xs text-warning-foreground">Settings to check: {warnings.map(([reason, count]) => `${REASON_WARNINGS[reason]} (${number(count ?? 0)})`).join("; ")}.</p>
          ) : null}
        </>
      )}
    </li>
  );
}

export function FormVerificationPanel({ data, settings }: { data: Overview; settings: VerificationSettings | null | undefined }) {
  const forms = (["waitlist", "texts", "founding_claim", "early_access"] as const).filter((form) => data.forms.some((row) => row.form === form) || settings?.forms.some((row) => row.form === form && row.mode !== "off"));
  return (
    <Panel flush title="Form checks (Turnstile)">
      {settings?.problems.length ? (
        <p role="status" className="mx-4 mt-4 rounded-xl border border-destructive/40 bg-destructive/8 px-4 py-2 text-sm text-strong">
          {settings.problems.join(" ")}
        </p>
      ) : null}
      <ul className="divide-y divide-border">
        {forms.length ? (
          forms.map((form) => <Row key={form} form={form} numbers={data.forms.find((row) => row.form === form) ?? null} settings={settings?.forms.find((row) => row.form === form) ?? null} />)
        ) : (
          <li className="px-4 py-3 text-sm text-muted-foreground sm:px-5">No verification data yet.</li>
        )}
      </ul>
      <p className="border-t border-border px-4 py-3 text-xs text-muted-foreground sm:px-5">
        Counted by the website after each submission, last {data.days} days, {number(data.daysWithData)} with any. A saved submission isn’t proof of a person. Conversion isn’t shown: visits to these pages aren’t counted.
        {settings ? ` This site: ${settings.environment} ${settings.deployment}${settings.testKeys ? ", Cloudflare’s test keys" : ""}.` : settings === null ? " This site’s settings couldn’t be read, so only the counts are shown." : ""}
      </p>
    </Panel>
  );
}

export function FormVerification() {
  const data = useQuery(api.formVerification.overview, {});
  const [settings, setSettings] = useState<VerificationSettings | null | undefined>(undefined);
  useEffect(() => {
    let current = true;
    readVerificationSettings().then(
      (value) => current && setSettings(value),
      () => current && setSettings(null),
    );
    return () => {
      current = false;
    };
  }, []);
  return data ? <FormVerificationPanel data={data} settings={settings} /> : null;
}
