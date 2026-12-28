/**
 * The cleaner's checklist drawn by the real component: one card per area, each task still its own record, counts that
 * never call skipped work done, and only the controls this way in is allowed.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("convex/react", () => ({ useQuery: () => undefined, useMutation: () => async () => undefined }));

const { Checklist, ProgressStrip } = await import("./checklist");
const { VisitActionsProvider } = await import("./visit-actions");
const { fileKey } = await import("./photos");
const { Finish } = await import("./visit-page");
const { totalsOf } = await import("@/lib/app/areas");
type Detail = Parameters<typeof Checklist>[0]["detail"];

const AT = Date.UTC(2027, 2, 2, 16, 5);
const item = (id: string, section: string | null, label: string, more: Record<string, unknown> = {}) => ({ id, section, areaKey: null, label, instruction: null, requiresPhoto: false, state: "pending", revision: 0, skipReason: null, by: null, at: null, ...more });
const detail = (checklist: unknown[], more: Record<string, unknown> = {}) =>
  ({ timezone: "America/Chicago", serviceType: "Standard clean", extras: [], areas: [], confirmsAreas: true, leadName: null, checklist, photos: { before: [], after: [], item: [], issue: [] }, required: { before: 0, after: 0 }, beforeSubmit: [], gaps: [], crew: [], ...more }) as unknown as Detail;
const draw = (d: Detail, locked = false, areaKinds: ("before" | "after")[] = ["before", "after"]) =>
  renderToStaticMarkup(
    <VisitActionsProvider actions={{ draftKey: "t" } as never}>
      <Checklist detail={d} locked={locked} areaKinds={areaKinds} />
    </VisitActionsProvider>,
  );
const words = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");

const FOUR = [item("k1", "Kitchen", "Counters"), item("b1", "Bath", "Mirror"), item("k2", "Kitchen", "Sink"), item("g1", null, "Bins")];

describe("the cleaner's checklist", () => {
  it("draws exactly three cards for Kitchen, Bath, Kitchen and an unnamed task, each row still its own item", () => {
    const html = draw(detail(FOUR));
    const cards = html.split('data-testid="area"').slice(1);
    expect(cards).toHaveLength(3);
    expect(cards.map((card) => [/<h2[^>]*>([^<]+)</.exec(card)![1], [...card.matchAll(/data-item="(\w+)"/g)].map((m) => m[1])])).toEqual([["Kitchen", ["k1", "k2"]], ["Bath", ["b1"]], ["General", ["g1"]]]);
    // Each control names its own task, so four "Done" buttons are not the same button.
    for (const label of ["Counters", "Mirror", "Sink", "Bins"]) expect(words(html)).toContain(`Mark done : ${label}`);
  });

  it("says 3 done, 1 skipped, 0 left, and labels a full bar as reviewed", () => {
    const answered = FOUR.map((row, index) => ({ ...row, revision: 1, by: "Lena", at: AT, ...(index < 3 ? { state: "done" } : { state: "skipped", skipReason: "Balcony door is locked" }) }));
    const strip = words(renderToStaticMarkup(<ProgressStrip totals={totalsOf(answered as never)} service="Standard clean" />));
    expect(strip).toContain("3 done · 1 skipped · 0 left");
    expect(strip).toContain("4 of 4 reviewed");
    expect(strip).not.toMatch(/4 of 4 done|all done|complete/i);
    const text = words(draw(detail(answered)));
    expect(text).toContain("Done by Lena, 10:05 AM");
    expect(text).toContain("Skipped: Balcony door is locked by Lena, 10:05 AM");
    // Three rows struck through, and never the skipped one.
    expect(draw(detail(answered)).match(/line-through/g)).toHaveLength(3);
    // An area with a skip is reviewed; only one with none is done.
    expect(text.match(/Tasks done/g)).toHaveLength(2);
    expect(text).toContain("All reviewed");
    expect(text).toContain("Undo");
  });

  it("offers no control once the visit is submitted", () => {
    const text = words(draw(detail([item("k1", "Kitchen", "Oven", { requiresPhoto: true, state: "done", revision: 1, by: "Lena", at: AT })]), true));
    expect(text).not.toMatch(/Undo|Skip with reason|Add photo/);
  });

  it("holds Done until a required photo is in, and says why", () => {
    const html = draw(detail([item("k1", "Kitchen", "Oven", { requiresPhoto: true })]));
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*aria-describedby="needs-k1"[^>]*data-testid="done-0"/);
    expect(words(html)).toContain("Needs a photo before it can be done");
  });

  it("shows no bar and no success for a visit without a checklist", () => {
    const html = draw(detail([]));
    expect(html).not.toContain("progressbar");
    expect(words(html)).toContain("No checklist was set for this job.");
  });

  it("keeps an area's photos and the lead's word to who may give them", () => {
    const zone = { key: "wc", name: "Restroom", photos: true, confirm: true, before: 1, after: 0, revision: 0, outcome: null };
    const rows = [item("r1", "Restroom", "Fixtures", { areaKey: "wc" })];
    const full = draw(detail(rows, { areas: [zone] }));
    expect(full).toContain('data-testid="before-wc-input"');
    expect(full).toContain('data-testid="complete-wc"');
    // The checklist link adds no area photo: it says where they are added instead.
    const focused = draw(detail(rows, { areas: [zone] }), false, []);
    expect(focused).not.toContain('type="file"');
    expect(words(focused)).toContain("1 before, 0 after received. Add this area's photos from your job link");
    const support = words(draw(detail(rows, { areas: [zone], confirmsAreas: false, leadName: "Lena" })));
    expect(support).toContain("The crew lead, Lena, confirms this area.");
    expect(support).not.toContain("Partial");
  });

  it("says where a missing step is finished when this link can't do it", () => {
    const html = renderToStaticMarkup(
      <VisitActionsProvider actions={{ draftKey: "t" } as never}>
        <Finish detail={detail(FOUR, { beforeSubmit: ["1 more after photo needed."], gaps: [{ code: "after", text: "1 more after photo needed." }] })} focus={{ purpose: "checklist", photoKind: null, allowed: ["complete"] }} />
      </VisitActionsProvider>,
    );
    expect(words(html)).toContain("Before and after photos are added from your job link, or from the photo link we text you.");
    expect(html).toMatch(/<button[^>]*data-testid="submit"[^>]*disabled=""/);
  });

  it("gives two long-named photos of one task two keys, and one photo always the same", () => {
    const name = "PXL_20270302_160512345.PORTRAIT.ORIGINAL-kitchen-counter-close-up";
    const a = fileKey("item:jd7abcdefghijklmnopqrstuvwxyz012", { name: `${name}-1.jpg`, size: 5, lastModified: 1 });
    expect(a).toBe(fileKey("item:jd7abcdefghijklmnopqrstuvwxyz012", { name: `${name}-1.jpg`, size: 5, lastModified: 1 }));
    expect(a).not.toBe(fileKey("item:jd7abcdefghijklmnopqrstuvwxyz012", { name: `${name}-2.jpg`, size: 5, lastModified: 1 }));
    expect(a.length).toBeLessThanOrEqual(80);
  });
});
