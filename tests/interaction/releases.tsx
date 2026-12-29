/**
 * Release notes in the browser checks (./check-releases.mjs): the real changelog list, the real HQ screens, What's new in
 * Help & Support and the product news choice, over answers the real backend gave for made-up notes
 * (convex/releaseScreens.test.ts writes them). `?part=` picks one.
 */
import { NotificationPreferences } from "@/components/app/settings/notification-preferences";
import { WhatsNew } from "@/components/app/help/whats-new";
import { ChangelogList } from "@/components/docs/changelog-list";
import { ReleaseEdition } from "@/components/hq/releases/edition";
import { ReleaseQueue } from "@/components/hq/releases/queue";
import { ReleaseSettingsPage } from "@/components/hq/releases/settings";
import { WeekSection } from "@/components/updates/week";
import { formatShipped } from "@/lib/app/shipped-day";

import { CATEGORY_INFO, NOTICE_CATEGORIES } from "../../convex/lib/notify/catalog";
import { AREA_LABEL, CATEGORY_LABEL, entryRevision } from "../../convex/lib/docs/releaseNotes";
import { updateHref, weekSummary, weeksOf } from "../../convex/lib/docs/weeks";
import { CHANGELOG } from "../../convex/lib/docs/changelog";
import screens from "../fixtures/releaseScreens.json";
import { SAMPLE_NOTES } from "../releaseSamples";

type HarnessWindow = Window & { __answers?: Record<string, unknown>; __notify?: () => void; __afterCall?: Record<string, (answers: Record<string, unknown>, args: never) => unknown> };
const part = () => new URLSearchParams(window.location.search).get("part") ?? "queue";

const feed = (unread: number) => ({ reading: "on", unread, items: SAMPLE_NOTES.map((note, at) => ({ id: note.id, date: note.date, title: note.title, body: note.body, who: note.who ?? null, steps: note.steps ?? [], category: note.category ? CATEGORY_LABEL[note.category] : null, area: note.area ? AREA_LABEL[note.area] : null, isNew: at < unread })) });
const preferences = (on: boolean) => ({ email: "olive@example.test", blocked: null, textQuiet: { start: "21:00", end: "07:00" }, recent: [], productNews: { frequency: "major", developers: false, developersOffered: true }, categories: NOTICE_CATEGORIES.map((category) => ({ category, label: CATEGORY_INFO[category].label, about: CATEGORY_INFO[category].about, on: category === "product" ? on : CATEGORY_INFO[category].defaultOn, locked: category === "security", changedAt: null, text: false, textable: false })) });

export function prepareReleases() {
  const w = window as HarnessWindow;
  const edition = part() === "sent" ? screens.sent : part() === "scheduled" ? screens.scheduled : screens.editing;
  Object.assign((w.__answers ??= {}), {
    "releases:overview": screens["releases:overview"],
    "releases:settings": screens["releases:settings"],
    "releases:get": edition.get,
    "releases:audience": edition.audience,
    // The email's logo comes from this page instead of a made-up host.
    "releases:preview": edition.preview?.map((row) => (row.email ? { ...row, email: { ...row.email, html: row.email.html.replaceAll("https://app.example.test/email/", "/email/") } } : row)) ?? null,
    "releaseFeed:feed": part() === "news-failed" ? new Error("The feed is down") : feed(2),
    "notifications:mine": preferences(false),
    "myPhone:mine": { available: false, phone: null, verified: false },
  });
  w.__afterCall = {
    "releaseFeed:seen": (answers) => void (answers["releaseFeed:feed"] = feed(0)),
    "notifications:setEmail": (answers, args: { on: boolean }) => void (answers["notifications:mine"] = preferences(args.on)),
  };
}

export function ReleasesDemo() {
  switch (part()) {
    case "changelog":
      return (
        <div className="mx-auto max-w-[760px]">
          <h1 className="text-2xl font-semibold">Changelog</h1>
          <ChangelogList items={[...SAMPLE_NOTES, ...CHANGELOG].map((entry) => ({ id: entry.id, revision: entryRevision(entry), date: entry.date, day: formatShipped(entry.date), audience: entry.audience, category: entry.category ? { id: entry.category, label: CATEGORY_LABEL[entry.category] } : null, area: entry.area ? AREA_LABEL[entry.area] : null, title: entry.title, body: entry.body, who: entry.who ?? null, how: entry.steps?.length ? updateHref(entry) : null, links: entry.links.map((link) => ({ label: link.label, to: link.href })) }))} />
        </div>
      );
    case "updates":
      return (
        <div className="mx-auto max-w-[780px]">
          {weeksOf(CHANGELOG).map((week) => (
            <WeekSection key={week.week} week={{ week: week.week, words: week.words, summary: weekSummary(week), items: week.entries.map((entry) => ({ id: entry.id, revision: entryRevision(entry), date: entry.date, category: entry.category ? { id: entry.category, label: CATEGORY_LABEL[entry.category] } : null, area: entry.area ? AREA_LABEL[entry.area] : null, title: entry.title, body: entry.body, steps: entry.steps ?? [], who: entry.who ?? null, links: entry.links.map((link) => ({ label: link.label, to: link.href })) })) }} />
          ))}
        </div>
      );
    case "changelog-empty":
      return <ChangelogList items={[]} />;
    case "news":
    case "news-failed":
      return (
        <div className="max-w-md">
          <label>
            Unsaved note
            <input className="border" />
          </label>
          <WhatsNew companyId={"c" as never} />
        </div>
      );
    case "preferences":
      return <NotificationPreferences />;
    case "settings":
      return <ReleaseSettingsPage />;
    case "queue":
      return <ReleaseQueue />;
    default:
      return <ReleaseEdition id="edition" />;
  }
}
