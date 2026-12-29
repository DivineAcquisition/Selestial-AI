/** Made-up release notes for previews, screens and the sample report. None of this shipped, and none of it is ever published. */
import type { ChangelogEntry } from "../convex/lib/docs/changelog";

export const SAMPLE_NOTES: ChangelogEntry[] = [
  { id: "2027-01-05-example-backup-offer", date: "2027-01-05", audience: "product", category: "new", area: "dispatch", title: "Choose who Dispatch asks first", body: "Set a backup cleaner on any recurring visit. When the usual cleaner can’t make it, Dispatch proposes your backup and waits for your approval before anyone is texted.", who: "Owners and Managers", major: true, steps: ["Open Dispatch, then Settings.", "Choose a backup cleaner on the visit, then save."], links: [{ label: "Open Dispatch settings", href: "/app/settings/dispatch" }] },
  { id: "2027-01-05-example-applicant-notes", date: "2027-01-05", audience: "product", category: "improved", area: "recruiter", title: "Read an applicant’s answers in one place", body: "Open an applicant to see every answer they gave, in the order they gave it, beside your own notes.", links: [{ label: "Open applicants", href: "/app/agents/recruiter" }] },
  { id: "2027-01-04-example-square", date: "2027-01-04", audience: "product", category: "fixed", area: "booking", title: "Book another visit after paying", body: "After paying on a booking form, select Book another visit to start a fresh booking. Before, the form could say the booking was open in another tab.", major: true, links: [] },
];
