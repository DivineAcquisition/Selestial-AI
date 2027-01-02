/**
 * A creative set for the scenario tests (convex/marketingCreativeSets.test.ts): everything through the product's own
 * functions, with the browser's part, drawing the file, stood in for by a small stored picture of the declared size.
 */
import { api } from "../convex/_generated/api";
import type { Doc, Id } from "../convex/_generated/dataModel";
import type { MixRow, Size } from "../convex/lib/marketing/creative/catalog";
import { asEdited, type Content } from "../convex/lib/marketing/creative/content";
import { finishFileChecks } from "./harness";
import type { Maple } from "./launchHarness";

const PNG = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0));
/** The first bytes of an MP4: enough for the file check. */
const MP4 = Uint8Array.from([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0, 0, 2, 0, 0x69, 0x73, 0x6f, 0x6d, 0x6d, 0x70, 0x34, 0x32]);
const SIZE: Record<Size, [number, number]> = { "4x5": [1080, 1350], "1x1": [1080, 1080], "9x16": [1080, 1920] };

export const put = (s: Maple, kind: "image" | "video" = "image") => s.t.run((ctx) => ctx.storage.store(new Blob([kind === "video" ? MP4 : PNG], { type: kind === "video" ? "video/mp4" : "image/png" })));
export async function asset(s: Maple, fields: Partial<Doc<"mediaAssets">> & { label: string }, permitted = true): Promise<Id<"mediaAssets">> {
  const storageId = await put(s, fields.kind === "video" ? "video" : "image");
  return s.t.run((ctx) => ctx.db.insert("mediaAssets", { companyId: s.companyId, kind: "image", origin: "original", storageId, contentType: fields.kind === "video" ? "video/mp4" : "image/png", size: 68, createdAt: Date.now(), ...(permitted ? { marketingPermission: { by: s.memberId, at: Date.now(), note: "They agreed by email" } } : {}), ...fields }));
}
export const see = async (s: Maple, setId: Id<"marketingCreativeSets">) => (await s.as.query(api.marketingCreativeSets.get, { companyId: s.companyId, setId }))!;
export type Seen = Awaited<ReturnType<typeof see>>;
export async function start(s: Maple, mix: MixRow[], more: { sizes?: Size[]; launchId?: Id<"marketingLaunches"> } = {}) {
  const { setId } = await s.as.mutation(api.marketingCreativeSets.create, { companyId: s.companyId, mix, sizes: more.sizes ?? ["4x5", "9x16"], ...(more.launchId ? { launchId: more.launchId } : {}) });
  await ops(s, setId, [{ op: "draft" }]);
  return setId;
}
export async function ops(s: Maple, setId: Id<"marketingCreativeSets">, list: object[], confirm?: boolean) {
  const { revision } = await see(s, setId);
  return s.as.mutation(api.marketingCreativeSets.change, { companyId: s.companyId, setId, revision, ops: list as never, ...(confirm ? { confirm } : {}) });
}
export async function edit(s: Maple, setId: Id<"marketingCreativeSets">, itemId: string, patch: (c: Content) => Partial<Content>) {
  const item = (await see(s, setId)).items.find((i) => i.id === itemId)!;
  return ops(s, setId, [{ op: "content", itemId: item.id, from: item.revisionId, content: asEdited({ ...item.content!, ...patch(item.content!) }) }]);
}
/** What the browser does for one output: asks, draws, uploads, answers. */
export async function render(s: Maple, setId: Id<"marketingCreativeSets">, itemId: string, size: Size, options: { lose?: boolean } = {}) {
  const item = (await see(s, setId)).items.find((i) => i.id === itemId)!;
  const begun = await s.as.mutation(api.marketingCreativeSets.startRender, { companyId: s.companyId, setId, itemId: item.id, revisionId: item.revisionId!, size });
  if (begun.state !== "yours" || options.lose) return begun;
  const [width, height] = SIZE[size];
  const files = [];
  for (let i = 0; i < (item.output === "carousel" ? item.content!.cards.length : 1); i += 1) files.push({ storageId: await put(s, item.output === "video" ? "video" : "image"), width, height });
  await s.as.mutation(api.marketingCreativeSets.finishRender, { companyId: s.companyId, renderId: begun.renderId, token: begun.token!, files, ...(item.output === "video" ? { poster: { storageId: await put(s), width, height }, seconds: 9 } : {}) });
  await finishFileChecks(s.t);
  return begun;
}
export async function makeAll(s: Maple, setId: Id<"marketingCreativeSets">, itemIds?: string[]) {
  for (const item of (await see(s, setId)).items) if (!itemIds || itemIds.includes(item.id)) for (const f of item.files) await render(s, setId, item.id, f.size);
}
export async function approveAds(s: Maple, setId: Id<"marketingCreativeSets">, itemIds: string[]) {
  const { items } = await see(s, setId);
  return s.as.mutation(api.marketingCreativeSets.approve, { companyId: s.companyId, setId, ads: items.filter((i) => itemIds.includes(i.id)).map((i) => ({ itemId: i.id, revisionId: i.revisionId! })) });
}
