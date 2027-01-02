/**
 * Where the Pay run's ribbons go (docs/finance/pay-run-page.md). A ribbon is one person's pay: its thickness is their
 * amount, on one scale for everyone on the page. The cards are measured where the page put them, so this holds at any
 * width and any number of people. Plain numbers in and out; the drawing is components/app/finance/pay-ribbons.tsx.
 */
export type Box = { x: number; y: number; w: number; h: number };
export type FlowItem = { id: string; cents: number; box: Box };
export type Piece = { x0: number; y0: number; x1: number; y1: number };
export type Ribbon = { id: string; size: number; /** From the panel to the first card, then between the cards above their own. */ pieces: Piece[]; /** Where it meets their card. */ land: { x: number; y: number } };

/** How far a ribbon tucks under the panel, and under a card, which is glass and would show it. */
const TUCK = 10;
const HEM = 3;
/** No ribbon is thinner than this, so the smallest pay is still seen. The amount itself is always written on the card. */
const THINNEST = 4;
const MOST_PER_CENT = 0.0036;

/** The ribbons from a panel to rows of cards under it. Cards in one column share it: the lower ones' ribbons pass between the cards above. */
export function fallingRibbons(panel: Box, items: readonly FlowItem[]): Ribbon[] {
  const columns: FlowItem[][] = [];
  for (const item of [...items].sort((a, b) => a.box.x - b.box.x || a.box.y - b.box.y)) {
    const last = columns.at(-1);
    if (last && Math.abs(last[0].box.x - item.box.x) < 2) last.push(item);
    else columns.push([item]);
  }
  if (!columns.length) return [];
  const sum = (list: readonly FlowItem[]) => list.reduce((s, i) => s + i.cents, 0);
  const total = Math.max(1, sum(items));
  const scale = Math.min(MOST_PER_CENT, (panel.w * 0.8) / total, ...columns.map((c) => Math.max(8, c[0].box.w - 36) / Math.max(1, sum(c))));
  const sizeOf = (item: FlowItem) => Math.max(THINNEST, item.cents * scale);
  const width = (list: readonly FlowItem[]) => list.reduce((s, i) => s + sizeOf(i), 0);
  // They leave the panel side by side, part of the way over to their own card, so none is pinched on the way down.
  let leaving = panel.x + panel.w / 2 - width(items) / 2;
  return columns.flatMap((column) => {
    let landing = column[0].box.x + column[0].box.w / 2 - width(column) / 2;
    return column.map((item, row) => {
      const size = sizeOf(item), x = landing + size / 2, from = (leaving + size / 2) * 0.42 + x * 0.58;
      landing += size;
      leaving += size;
      const pieces: Piece[] = [{ x0: from, y0: panel.y + panel.h - TUCK, x1: x, y1: column[0].box.y + HEM }];
      for (let i = 1; i <= row; i += 1) pieces.push({ x0: x, y0: column[i - 1].box.y + column[i - 1].box.h - HEM, x1: x, y1: column[i].box.y + HEM });
      return { id: item.id, size, pieces, land: { x, y: item.box.y } };
    });
  });
}

/** On a phone: one trunk down the side, thinner each time someone's pay leaves it. `gutter` is the room left of the cards. */
export function trunkRibbons(panel: Box, items: readonly FlowItem[], gutter: number): { id: string; size: number; x: number; from: number; y: number; to: number }[] {
  const total = Math.max(1, items.reduce((s, i) => s + i.cents, 0));
  const room = gutter - 24;
  const thin = Math.min(1.5, room / Math.max(1, items.length));
  const raw = items.map((i) => Math.max(thin, (i.cents / total) * room));
  // One or two people would make it a slab: everyone is drawn thinner together, so they still compare.
  const fit = Math.min(1, room / raw.reduce((s, r) => s + r, 0), (room * 0.55) / Math.max(...raw, 1));
  let right = panel.x + 8 + room;
  return items.map((item, i) => {
    const size = raw[i] * fit, x = right - size / 2;
    right -= size;
    return { id: item.id, size, x, from: panel.y + panel.h - TUCK, y: item.box.y + item.box.h / 2, to: item.box.x };
  });
}

/** How many cards sit side by side: as many as fit at a readable width, and never more than there are. */
export const columnsFor = (width: number, cards: number, least = 168, gap = 12) => Math.max(1, Math.min(cards, Math.floor((width + gap) / (least + gap))));

/** The most people drawn as cards at once. The rest are one card that says how many and how much, and opens them. */
export const CARDS = 24;

/** What a pay run says as the page's answer, from where each of its payments stands. Never "paid": only the Owner's word is that. */
export function runAnswer(stages: readonly string[], scheduled: string | null): string {
  const count = (...which: string[]) => stages.filter((s) => which.includes(s)).length;
  const back = count("returned", "needs_attention", "failed", "unknown"), going = count("processing", "sent", "started"), waiting = count("checking_funds"), collecting = count("collecting"), clearing = count("clearing");
  if (scheduled && !back && !going) return `Set for ${scheduled}.`;
  if (back) return `${back} ${back === 1 ? "needs" : "need"} you.${going ? ` ${going} on the way.` : ""}`;
  if (collecting) return "The money is leaving your bank.";
  if (clearing && !going) return "The money cleared. Contractors are next.";
  if (waiting && !going) return "Checking your balance, then sending.";
  if (going && going === count("sent")) return going === 1 ? "Sent. Confirm it when it arrives." : `${going === 2 ? "Both" : `All ${going}`} sent. Confirm each as it arrives.`;
  if (going) return `${going} on the way.`;
  return "This run is finished.";
}
/** A run with something still to happen or to confirm: what the page shows when nobody new is ready to pay. */
export const underWay = (stages: readonly string[]) => stages.some((s) => ["scheduled", "checking_funds", "collecting", "clearing", "processing", "sent", "started", "needs_attention", "unknown"].includes(s));
