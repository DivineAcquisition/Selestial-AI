import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { CONTROL, FAQ, LEVEL_WORDS, type LevelId } from "@/lib/marketing/content";
import { BOOKING, SEEN, visitDetail } from "@/lib/marketing/screens";

import { ACTIONS, initialLevel } from "../../../convex/lib/permissionCatalog";
import { templateById } from "../../../convex/lib/services/templates";
import { RulesDial } from "./rules-dial";
import { SeenStreet } from "./seen-street";

const words = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");
const source = (path: string) => readFileSync(join(process.cwd(), path), "utf8");
const starts = (key: string) => initialLevel(ACTIONS.find((action) => action.key === key)!);

describe("How much should it do without you?", () => {
  const html = renderToStaticMarkup(<RulesDial />);

  it("offers the app's own four levels, each with its answer in the page", () => {
    const levels = Object.keys(LEVEL_WORDS) as LevelId[];
    expect(html.match(/type="range"/g)).toHaveLength(1);
    expect(html).toContain(`max="${levels.length - 1}"`);
    for (const id of levels) {
      expect(words(html)).toContain(LEVEL_WORDS[id].label);
      expect(words(html)).toContain(CONTROL.slider.stops[id].state);
    }
    expect(html.match(/data-level="[a-z_]+" aria-hidden="false"/g)).toEqual([`data-level="${CONTROL.slider.start}" aria-hidden="false"`]);
  });

  it("starts where a new company starts, on an action that can go all the way up", () => {
    const action = ACTIONS.find((item) => item.key === CONTROL.slider.action)!;
    expect(starts(action.key)).toBe(CONTROL.slider.start);
    expect([undefined, "execute"]).toContain(action.ceiling);
    expect(action.agent).toBe(CONTROL.slider.agent);
  });

  it("quotes the Standard clean's own price for inside the fridge", () => {
    const fridge = templateById("res-standard")!.spec.addOns.find((item) => /inside the fridge/i.test(item.label))!;
    expect(JSON.stringify(fridge)).toContain("3500");
    expect(CONTROL.slider.reply).toContain("$35 extra");
  });

  it("says what starts on Ask me first as the permission catalog has it", () => {
    for (const key of ["sales.reply_and_quote", "sales.follow_up", "dispatch.send_replacement_offer"]) expect(starts(key), key).toBe("propose");
    expect(["off", "propose"]).toContain(starts("recruiter.send_offer"));
    // Client Care's four basics start allowed: neither line may say everything waits.
    expect(ACTIONS.filter((action) => action.outsider && ["execute", "execute_and_report"].includes(initialLevel(action))).map((action) => action.key)).toEqual(["care.answer_question", "care.acknowledge", "care.send_invoice_link", "care.complaint_intake"]);
    for (const text of [CONTROL.lead, FAQ.items.find((item) => item.q === "Can I review replies first?")!.a]) {
      expect(text).toContain("lmost every");
      expect(text).toContain("Client Care starts out allowed to answer clients from their own records, confirm a request or complaint arrived, and send a payment link");
    }
  });
});

describe("See it with your name on it", () => {
  const html = renderToStaticMarkup(<SeenStreet />);

  it("follows one clean over three captioned stills, dated from its records", () => {
    expect(html.match(/<figure/g)).toHaveLength(3);
    expect(html.match(/ inert=""/g)).toHaveLength(3);
    for (const stop of SEEN.stops) for (const text of [stop.when, stop.what, stop.caption]) expect(words(html), text).toContain(text);
    const at = (time: number) => new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", weekday: "long", hour: "numeric", minute: "2-digit" }).format(time).replace(/\s+/g, " ").replace(" at ", ", ").replace(/^(\w+) /, "$1, ");
    expect(at(BOOKING.calendar.now)).toBe(SEEN.stops[0].when);
    expect(at(visitDetail("checklist").checkedInAt)).toBe(SEEN.stops[2].when);
    expect(html).not.toMatch(/<(main|footer|h1|h2)[\s>]/);
    // The only headings are the three signs over the phones.
    expect(html.match(/<h3/g)).toHaveLength(3);
  });

  it("colors only what a company can color: a cleaner's page has no color setting", () => {
    expect(source("src/components/cleaner/shell.tsx")).not.toMatch(/brandColor|accentColor/);
    expect(source("src/components/marketing/seen-street.tsx")).toMatch(/offer: \(\{ company \}\)/);
    expect(SEEN.yours.note).toContain("Cleaners’ pages carry your name");
  });

  it("keeps the typed name in the component: no form, request, storage or analytics", () => {
    expect(html).not.toMatch(/<form/);
    expect(source("src/components/marketing/seen-street.tsx")).not.toMatch(/fetch\(|localStorage|sessionStorage|sendBeacon|track\w*\(|useMutation|useAction/);
  });
});
