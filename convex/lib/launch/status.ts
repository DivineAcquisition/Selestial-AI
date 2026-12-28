/** Where a launch stands, read from its own records: the result screen, Home and Chat all say this and nothing else. */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { supportAddressOf } from "../email/support";
import { isOwner } from "../roles";
import { CHECKLIST, headline, MOVING, ROWS, rowState, STATE_WORDS, type ItemState } from "./checklist";

type Ctx = QueryCtx | MutationCtx;
/** More pieces than any company can have, so a read is never cut short. */
export const ALL = 400;
export const launchOf = (ctx: Ctx, companyId: Id<"companies">) => ctx.db.query("launches").withIndex("by_company", (q) => q.eq("companyId", companyId)).first();
export const itemsOf = (ctx: Ctx, launchId: Id<"launches">) => ctx.db.query("launchItems").withIndex("by_launch_order", (q) => q.eq("launchId", launchId)).take(ALL);

export async function statusOf(ctx: Ctx, company: Doc<"companies">, role: Parameters<typeof isOwner>[0]) {
  const launch = await launchOf(ctx, company._id);
  if (!launch?.approved) return null;
  const items = await itemsOf(ctx, launch._id);
  const recent = await ctx.db.query("launchLog").withIndex("by_launch_at", (q) => q.eq("launchId", launch._id)).order("desc").take(200);
  const rows = ROWS.map((row) => {
    const mine = items.filter((item) => item.row === row);
    const real = mine.filter((item) => !["private", "not_on_plan", "undone"].includes(item.state));
    return {
      row, title: CHECKLIST[row].title, outcome: CHECKLIST[row].outcome, proof: CHECKLIST[row].proof, home: CHECKLIST[row].home, state: rowState(mine), ready: real.filter((item) => item.state === "done").length, total: real.length,
      items: mine.map((item) => ({ key: item.key, title: item.title, kind: item.kind, state: item.state, stateWords: item.state === "waiting" && item.blocker?.who === "owner" ? STATE_WORDS.needs_you : STATE_WORDS[item.state as ItemState], words: item.words, how: item.how ?? null, links: item.links, facts: item.facts, live: item.live ?? null, blocker: item.blocker ?? null, checkedAt: item.checkedAt ?? null, area: item.about.area ?? null, canRetry: !MOVING.includes(item.state) && item.state !== "private" && item.state !== "not_on_plan" && item.state !== "undone" })),
    };
  });
  const support = await supportAddressOf(ctx, company._id);
  const publicLinks = ["form:residential", "form:commercial", "apply:residential", "apply:commercial"].map((key) => { const item = items.find((row) => row.key === key); return { key, title: item?.title ?? "", state: item?.state ?? "private", words: item?.words ?? "", message: null as string | null, url: item && item.live?.published ? (item.links.find((link) => link.public)?.href ?? null) : null, open: item?.state === "done" }; });
  // Words for an owner to post with each hiring link: the role, the place and the kind they approved. No pay, no promise.
  for (const row of publicLinks) {
    if (!row.key.startsWith("apply:") || !row.open || !row.url) continue;
    const line = row.key.slice(6) as "residential" | "commercial";
    const choice = launch.approved.decisions.hiring[line];
    const who = line === "residential" ? "home cleaners" : "commercial cleaners";
    const where = choice.location ? ` in ${choice.location}` : "";
    const name = company.name;
    row.message = choice.mode === "opening" ? `${name} is hiring ${who}${where}. Apply here: ${row.url}` : `${name} keeps a list of ${who}${where} for future work. There's no opening right now. Leave your details here: ${row.url}`;
  }
  const careItem = items.find((row) => row.key === "care:address");
  return {
    status: launch.status, version: launch.version, approvedAt: launch.approved.at, checkedAt: launch.checkedAt ?? launch.approved.at, isOwner: isOwner(role), company: company.name,
    headline: headline(items), rows, publicLinks,
    // Only a tested address is ever shown as the one to give out.
    support: careItem?.state === "done" || (careItem?.state === "working" && support?.verifiedAt !== undefined) ? (careItem.facts.find((row) => row.label === "Address")?.value ?? support?.address ?? null) : null, supportWords: careItem?.words ?? null,
    creative: { images: items.filter((row) => row.key.startsWith("creative:image") && row.state === "done").length, videos: items.filter((row) => row.key.startsWith("creative:video") && row.state === "done").length },
    log: recent.map((row) => ({ id: row._id, key: row.key, title: row.title, what: row.what, words: row.words, at: row.at })),
  };
}
