/**
 * An edition's words: the subject and links it falls back on, what keeps it from being approved, the fingerprint an
 * approval is bound to, and the email itself. No model writes anything here; the same edition always reads the same.
 *
 * One email can go to people on different plans. Each gets only the notes for them, and the subject, preheader, opening
 * and button never name one they don't get: a person who gets every note reads the words staff approved; anyone else reads
 * a subject made from their own notes, by the rules below, which HQ shows before approval.
 */
import { sha256 } from "../agreements/hash";
import type { ChangelogEntry } from "../docs/changelog";
import { docPageById, pagePath } from "../docs/catalog";
import { CATEGORY_LABEL, entryProblems, entryRevision, isCalendarDate, privateWordsIn, publicEntry, saysLimited } from "../docs/releaseNotes";
import { updateHref } from "../docs/weeks";
import { action, escapeHtml, eyebrow, FONT, paragraph, renderEmail, textLink, title, TOKENS, type Block } from "../email/kit";
import { SELESTIAL_POSTAL_ADDRESS } from "../email/platformIdentity";
import { emailAssets, type Email } from "../email/templates/shared";
import type { DocAudience } from "../docs/model";
import type { Rule } from "./rules";
import type { ApprovalMode, EditionKind, Reach } from "./schema";

export type Item = { entry: ChangelogEntry; rule?: Rule; evidence?: { availableOn: string; note: string; reference?: string } };
export type Words = { kind: EditionKind; audience: DocAudience; reach?: Reach; subject: string; preheader: string; intro: string; cta?: { label: string; href: string }; items: Item[] };
/** `updates` is the weekly page's own host. Until it has one, that page is on the public site. */
export type Origins = { docs: string; app: string; site: string; updates?: string };

/** Changing how the email is built changes what was approved, so this is part of the fingerprint. Raise it with the template. */
const TEMPLATE = 2;
export const MAX_ITEMS = 8;

// ── Where links go ───────────────────────────────────────────────────────────────────────────────

const DOCS = ["/changelog", "/developers", "/using-selestial", "/walkthroughs"];
const UPDATES = "/updates";
const under = (path: string, base: string) => path === base || path.startsWith(`${base}/`) || path.startsWith(`${base}#`) || path.startsWith(`${base}?`);

/** A guide's id or one of Selestial's own paths, as a full address on the host that serves it. Null for anything else. */
export function addressFor(href: string, origins: Origins): string | null {
  if (href.startsWith("doc:")) {
    const page = docPageById(href.slice(4));
    return page ? `${origins.docs}${pagePath(page)}` : null;
  }
  if (!/^\/(?!\/)/.test(href)) return null;
  if (DOCS.some((base) => under(href, base))) return `${origins.docs}${href}`;
  if (origins.updates && under(href, UPDATES)) return `${origins.updates}${href.slice(UPDATES.length) || "/"}`;
  return `${under(href, "/app") ? origins.app : origins.site}${href}`;
}

/** Where a note is read: in its week on the updates page, or on the changelog for a developer's. */
export const noteHref = (entry: Pick<ChangelogEntry, "id" | "date" | "audience">) => (entry.audience === "developers" ? `/changelog#${entry.id}` : updateHref(entry));
const everyUpdate = (audience: DocAudience) => (audience === "developers" ? "/changelog?audience=developers" : UPDATES);

/** Every page the email opens, as staff should check them before approving. */
export function destinations(words: Words, origins: Origins): { label: string; url: string }[] {
  if (!words.items.length) return [];
  const links = [buttonFor(words, words.items), ...words.items.flatMap((item) => item.entry.links), ...(words.items.length > 1 ? words.items.map((item) => ({ label: item.entry.title, href: noteHref(item.entry) })) : []), { label: "See every update", href: everyUpdate(words.audience) }];
  const seen = new Map<string, string>();
  for (const link of links) {
    const url = addressFor(link.href, origins);
    if (url && !seen.has(url)) seen.set(url, link.label);
  }
  return [...seen].map(([url, label]) => ({ label, url }));
}

/** The one button. Someone who doesn't get every note is never sent to one of the others. */
export function buttonFor(words: Words, items: readonly Item[]): { label: string; href: string } {
  if (words.cta && items.length === words.items.length) return words.cta;
  if (items.length === 1) return items[0].entry.links[0] ?? { label: "Read the update", href: noteHref(items[0].entry) };
  return { label: "See what’s new", href: everyUpdate(words.audience) };
}

// ── The subject ──────────────────────────────────────────────────────────────────────────────────

const LEAD: Record<EditionKind, string> = { announcement: "New in Selestial", weekly: "This week in Selestial", monthly: "This month in Selestial" };

const clip = (text: string, most: number) => (text.length <= most ? text : `${text.slice(0, most - 1).replace(/\s+\S*$/, "")}…`);

/** A subject and preheader from these notes alone. */
export function plainSubject(kind: EditionKind, items: readonly Item[]): { subject: string; preheader: string } {
  if (!items.length) return { subject: "", preheader: "" };
  const [first, ...rest] = items.map((item) => item.entry);
  if (kind === "announcement" && !rest.length) return { subject: clip(first.title, 78), preheader: clip(first.body, 110) };
  const also = rest.length ? clip(`Also: ${rest.map((entry) => entry.title).join("; ")}`, 110) : clip(first.body, 110);
  return { subject: clip(`${LEAD[kind]}: ${first.title}`, 78), preheader: also };
}

export function headFor(words: Words, items: readonly Item[]): { subject: string; preheader: string; intro: string } {
  const plain = plainSubject(words.kind, items);
  if (items.length < words.items.length) return { ...plain, intro: "" };
  return { subject: words.subject.trim() || plain.subject, preheader: words.preheader.trim() || plain.preheader, intro: words.intro.trim() };
}

// ── What stops an approval ───────────────────────────────────────────────────────────────────────

/** Everything still to settle, in words. `published`: the notes already on this release's public changelog. */
export function editionProblems(words: Words, published: readonly ChangelogEntry[]): string[] {
  const problems: string[] = [];
  if (!words.items.length) return ["There are no notes in it."];
  if (words.items.length > MAX_ITEMS) problems.push(`It has more than ${MAX_ITEMS} notes.`);
  const live = new Map(published.map((entry) => [entry.id, entryRevision(entry)]));
  const seen = new Set<string>();
  for (const { entry, rule, evidence } of words.items) {
    const named = `“${entry.title || entry.id}”`;
    if (seen.has(entry.id)) problems.push(`${named} is in it twice.`);
    seen.add(entry.id);
    problems.push(...entryProblems(entry).map((problem) => `${named}: ${problem}`));
    if (entry.audience !== words.audience) problems.push(`${named} is for ${entry.audience === "developers" ? "developers" : "people using Selestial"}. Keep the two in emails of their own.`);
    if (words.reach === "affected") {
      // It goes to people who didn't ask for news, so it may hold only what they have to act on, and only where that is true.
      if (entry.category !== "action_required") problems.push(`${named} isn’t Action required. A service notice holds only what someone has to act on: send anything else as product news.`);
      if (!rule?.condition) problems.push(`${named}: choose what makes a company affected.`);
    } else {
      if (rule?.condition) problems.push(`${named} is for affected companies only. Send it as a service notice.`);
      if (words.kind === "announcement" && !entry.major) problems.push(`${named} isn’t marked as a major update. It is on the updates page; only major updates are emailed.`);
    }
    if (saysLimited(entry)) problems.push(`${named} reads as a limited release. Those aren’t announced until everyone it is for has it.`);
    if (!rule || !rule.roles.length) problems.push(`${named}: choose who it is for.`);
    if (live.get(entry.id) === entryRevision(entry)) continue;
    // Not public yet: a person has to say it is really available, since when, and how they know.
    if (!evidence || !evidence.note.trim() || !isCalendarDate(evidence.availableOn)) problems.push(`${named}: record what shows it is live, and the day it became available. A merge or a preview doesn’t.`);
    else if (evidence.availableOn !== entry.date) problems.push(`${named}: its date is ${entry.date}, and the evidence says it became available on ${evidence.availableOn}.`);
  }
  if (words.subject.length > 100) problems.push("The subject is longer than 100 characters.");
  if (words.preheader.length > 160) problems.push("The preheader is longer than 160 characters.");
  if (words.intro.length > 400) problems.push("The opening is longer than 400 characters.");
  if (/[\r\n]/.test(words.subject + words.preheader)) problems.push("The subject and preheader are one line each.");
  if (words.cta) {
    if (!words.cta.label.trim() || words.cta.label.length > 40) problems.push("The button needs a label of at most 40 characters.");
    if (!addressFor(words.cta.href, { docs: "https://d", app: "https://a", site: "https://s" })) problems.push("The button must open a guide or a page on Selestial’s own site.");
  }
  if (words.reach === "affected" && (words.audience !== "product" || words.kind !== "announcement")) problems.push("A service notice goes on its own, to people using Selestial.");
  for (const why of new Set([words.subject, words.preheader, words.intro, words.cta?.label ?? ""].flatMap(privateWordsIn))) problems.push(`The email’s own words contain ${why}.`);
  return problems;
}

/** What an approval is bound to: every word, who gets each note, every link, how and when it goes. */
export function approvalDigest(words: Words, how: { mode: ApprovalMode; sendAt?: number; timezone: string }): string {
  return sha256(
    JSON.stringify([
      TEMPLATE,
      words.kind,
      words.audience,
      words.reach ?? null,
      words.subject,
      words.preheader,
      words.intro,
      words.cta ? [words.cta.label, words.cta.href] : null,
      words.items.map(({ entry, rule }) => [publicEntry(entry), rule ? [[...rule.agents].sort(), rule.fullPlan, rule.feature ?? null, rule.condition ?? null, [...rule.roles].sort()] : null]),
      how.mode,
      how.sendAt ?? null,
      how.timezone,
    ]),
  );
}

// ── The email ────────────────────────────────────────────────────────────────────────────────────

const line = (style: string, words: string, name: string) => `<p style="margin:0;font-family:${FONT};${style}word-break:break-word;" class="${name}">${words}</p>`;

/** How to get to it, numbered. Real numbers in the words, so every mail program shows them the same way. */
export function stepsBlock(steps: readonly string[], act = false): Block {
  const heading = act ? "What to do" : "How to use it";
  const row = (step: string, i: number) =>
    `<tr><td width="22" valign="top" style="font-family:${FONT};font-size:14px;line-height:22px;font-weight:700;color:${TOKENS.violetDeep};" class="sx-link">${i + 1}.</td><td style="font-family:${FONT};font-size:14px;line-height:22px;color:${TOKENS.secondary};padding-bottom:4px;word-break:break-word;" class="sx-sub">${escapeHtml(step)}</td></tr>`;
  return {
    html: `<p style="margin:0 0 4px;font-family:${FONT};font-size:13px;line-height:20px;font-weight:700;color:${TOKENS.text};" class="sx-text">${heading}</p><table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%">${steps.map(row).join("")}</table>`,
    text: [`${heading}:`, ...steps.map((step, i) => `${i + 1}. ${step}`)].join("\n"),
  };
}

/** One note among several: its kind, its name, what changed, how to use it, and a link of its own when its page is live. */
export function noteBlock(entry: ChangelogEntry, url: string | null): Block {
  const kind = entry.category ? CATEGORY_LABEL[entry.category] : null;
  const who = entry.who ? `Who it’s for: ${entry.who}` : null;
  const steps = entry.steps?.length ? stepsBlock(entry.steps, entry.category === "action_required") : null;
  const name = url ? `<a href="${escapeHtml(url)}" target="_blank" style="color:${TOKENS.text};text-decoration:none;" class="sx-text">${escapeHtml(entry.title)}</a>` : escapeHtml(entry.title);
  return {
    html: [
      `<div style="border-top:1px solid ${TOKENS.border};padding-top:18px;" class="sx-rule">`,
      kind ? line(`font-size:12px;line-height:18px;font-weight:700;color:${TOKENS.violetDeep};`, escapeHtml(kind), "sx-link") : "",
      `<h2 style="margin:2px 0 6px;font-family:${FONT};font-size:17px;line-height:24px;font-weight:650;color:${TOKENS.text};word-break:break-word;" class="sx-text">${name}</h2>`,
      line(`font-size:15px;line-height:24px;color:${TOKENS.secondary};`, escapeHtml(entry.body), "sx-sub"),
      steps ? `<div style="padding-top:10px;">${steps.html}</div>` : "",
      who ? line(`padding-top:6px;font-size:13px;line-height:20px;color:${TOKENS.secondary};`, escapeHtml(who), "sx-sub") : "",
      `</div>`,
    ].join(""),
    text: [`${kind ? `[${kind}] ` : ""}${entry.title}`, entry.body, steps?.text ?? null, who, url].filter(Boolean).join("\n"),
  };
}

/** A service notice has no unsubscribe link: it isn't news, and turning news off never stops it. */
export type Frame = { origins: Origins; preferencesUrl: string; unsubscribeUrl?: string };

/** The email for someone who gets `items`, a part of what was approved or all of it. */
export function editionEmail(words: Words, items: readonly Item[], frame: Frame): Email {
  const { subject, preheader, intro } = headFor(words, items);
  const button = buttonFor(words, items);
  const blocks: Block[] = [];
  if (items.length === 1) {
    const { entry } = items[0];
    blocks.push(eyebrow(entry.category ? CATEGORY_LABEL[entry.category] : LEAD[words.kind]), title(entry.title));
    if (intro) blocks.push(paragraph(intro));
    blocks.push(paragraph(entry.body));
    if (entry.steps?.length) blocks.push(stepsBlock(entry.steps, entry.category === "action_required"));
    if (entry.who) blocks.push(paragraph(`Who it’s for: ${entry.who}`));
  } else {
    blocks.push(title(LEAD[words.kind]));
    if (intro) blocks.push(paragraph(intro));
    blocks.push(...items.map(({ entry }) => noteBlock(entry, addressFor(noteHref(entry), frame.origins))));
  }
  const url = addressFor(button.href, frame.origins);
  if (url) blocks.push(action({ label: button.label, url }));
  const every = everyUpdate(words.audience);
  if (button.href !== every) blocks.push(textLink({ label: "See every update", url: addressFor(every, frame.origins)! }));
  const mail = renderEmail({
    identity: { kind: "platform", markUrl: emailAssets(frame.origins.app).mark },
    preheader,
    blocks,
    footer: {
      reason: words.reach === "affected" ? "You’re getting this because it changes how your account works. It isn’t product news." : "You’re getting this because you turned on Product news in Selestial’s notification settings.",
      preferencesUrl: frame.preferencesUrl,
      unsubscribeUrl: frame.unsubscribeUrl,
      postalAddress: SELESTIAL_POSTAL_ADDRESS,
    },
  });
  return { subject, preheader, ...mail };
}
