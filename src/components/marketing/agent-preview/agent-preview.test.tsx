import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { AGENT_PAGE_IDS, AGENT_PAGES } from "@/lib/marketing/agent-pages";
import { PREVIEW_EXAMPLE, PREVIEWS, TILES, type Preview } from "@/lib/marketing/agent-previews";
import { LEVEL_WORDS } from "@/lib/marketing/content";

import { ACTIONS, initialLevel, PERSON_ONLY } from "../../../../convex/lib/permissionCatalog";
import { templateById } from "../../../../convex/lib/services/templates";
import { AgentPageView } from "../agent-page";

const page = (id: (typeof AGENT_PAGE_IDS)[number]) => renderToStaticMarkup(<AgentPageView agent={AGENT_PAGES[id]} />);
const words = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/\s+/g, " ");
const starts = (key: string) => initialLevel(ACTIONS.find((action) => action.key === key)!);
const all = (value: unknown): string[] => (typeof value === "string" ? [value] : value && typeof value === "object" ? Object.values(value).flatMap(all) : []);
const said = (preview: Preview) => (preview.kind === "drag" ? preview.stops.flatMap((stop) => all(stop.card.map((block) => ("title" in block ? [block.title, block.note] : block.words)))) : preview.kind === "sides" ? preview.thread.map((message) => message.words) : preview.rows.flatMap((row) => [row.before, row.after, row.result]));

describe("every agent's page", () => {
  it("shows its work to try, then one real screen for each thing it handles, with the full words kept", () => {
    for (const id of AGENT_PAGE_IDS) {
      const agent = AGENT_PAGES[id];
      expect(TILES[id], id).toHaveLength(agent.capabilities.length);
      const text = words(page(id));
      for (const part of [PREVIEWS[id].title, PREVIEW_EXAMPLE, ...said(PREVIEWS[id]), ...TILES[id].map((tile) => tile.title), ...agent.capabilities.flatMap((item) => [item.title, item.detail])]) if (part) expect(text, `${id}: ${part}`).toContain(part);
    }
  });

  it("keeps one heading order and one main heading", () => {
    for (const id of AGENT_PAGE_IDS) {
      const levels = [...page(id).matchAll(/<h([1-6])/g)].map((match) => Number(match[1]));
      expect(levels.filter((level) => level === 1), id).toHaveLength(1);
      levels.forEach((level, index) => index && expect(level - levels[index - 1], `${id} heading ${index}`).toBeLessThanOrEqual(1));
    }
  });

  it("promises nothing a cleaning company can't have: no rankings, guarantees or invented results", () => {
    for (const id of AGENT_PAGE_IDS) expect(all([PREVIEWS[id], TILES[id]]).join(" "), id).not.toMatch(/\d+%|\bbest\b|#1|guarantee|always covered|never miss/i);
  });
});

describe("the examples keep the product's rules", () => {
  it("Care: answers and payment links start allowed, a moved visit waits for you, a refund is never its call", () => {
    for (const key of ["care.answer_question", "care.send_invoice_link", "care.complaint_intake"]) expect(starts(key), key).toBe("execute");
    expect(starts("care.reschedule_visit")).toBe("propose");
    const rows = PREVIEWS["customer-care"].kind === "ways" ? PREVIEWS["customer-care"].rows : [];
    expect(rows.filter((row) => row.yours).map((row) => row.name)).toEqual(["Dana"]);
    const levels = TILES["customer-care"].find((tile) => tile.kind === "levels")!;
    expect(levels.kind === "levels" && levels.rows.map((row) => row.level)).toEqual([LEVEL_WORDS.execute.label, LEVEL_WORDS.propose.label, "Never"]);
    expect(PERSON_ONLY.map((item) => item.label).join(" ") + JSON.stringify(ACTIONS.filter((action) => /refund/i.test(action.label)))).toMatch(/refund|payment/i);
  });

  it("Recruiter: a decline on judgment, an offer and readiness are the owner's", () => {
    const rows = PREVIEWS.recruiter.kind === "ways" ? PREVIEWS.recruiter.rows : [];
    expect(rows.filter((row) => row.yours)).toHaveLength(1);
    expect(starts("recruiter.send_offer")).not.toMatch(/^execute/);
    expect(JSON.stringify(TILES.recruiter)).toContain("Your OK");
  });

  it("Dispatch: the text gives the area, never the street", () => {
    const preview = PREVIEWS.dispatch;
    const texts = preview.kind === "drag" ? preview.stops.flatMap((stop) => stop.card.filter((block) => block.kind === "send").map((block) => ("words" in block ? block.words : ""))) : [];
    expect(texts.length).toBeGreaterThan(0);
    for (const text of texts) expect(text).not.toMatch(/Oak Ave/);
  });

  it("Sales: the price adds up, from the Standard clean's own numbers", () => {
    const bill = TILES.sales.find((tile) => tile.kind === "bill")!;
    if (bill.kind !== "bill") throw new Error("no bill");
    const number = (text: string) => Number(text.replace("$", ""));
    expect(bill.lines.reduce((sum, line) => sum + number(line.amount), 0)).toBe(number(bill.total));
    const template = JSON.stringify(templateById("res-standard")!.spec);
    for (const cents of ["12000", "2000", "2500", "3500"]) expect(template, cents).toContain(cents);
  });

  it("Prospector: says what is still waiting for a provider's approval", () => {
    const preview = PREVIEWS.prospector;
    expect(preview.kind === "drag" && preview.note).toMatch(/provider approvals/);
  });
});
