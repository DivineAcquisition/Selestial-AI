/**
 * Staff › Tutorials: a new lesson waiting for review is shown beside the guide it belongs to, clearly a draft, and
 * its video loads only when someone asks to watch it.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { LESSONS_FOR_REVIEW } from "../../../convex/lib/tutorials/lessons";

const row = (id: string, extra: Record<string, unknown> = {}) => ({
  id, title: "Build your services and pricing", platform: "spreadsheet", state: "published", media: { version: 1, video: "/v1.mp4", poster: "/v1.jpg", captions: "/v1.vtt", durationSeconds: 39.5 },
  mediaOverridden: false, contentVersion: 1, docsCheckedOn: "2026-11-26", interfaceVerifiedOn: "2026-11-26", hasTranscript: true, sources: [], note: null, updatedBy: null, reports: [], library: null, lesson: null, ...extra,
});
let rows: unknown[] = [];

vi.mock("convex/react", () => ({ useQuery: (_: unknown, args: Record<string, unknown>) => (args && "days" in args ? undefined : Object.assign([...rows], { capabilities: [] })), useMutation: () => async () => null }));

const { TutorialsAdmin } = await import("./tutorials");

describe("Staff › Tutorials", () => {
  it("shows a lesson waiting for review as a draft, without loading its video", () => {
    rows = [row("setup-services", { lesson: LESSONS_FOR_REVIEW["setup-services"] })];
    const html = renderToStaticMarkup(<TutorialsAdmin />);
    expect(html).toContain("New video to review");
    expect(html).toContain("Lesson 2: Build a service and check what a customer will pay");
    expect(html).toContain("Draft, version 2");
    expect(html).toContain("Owners don&#x27;t see this");
    expect(html).toContain("/tutorials/setup-services/v2/transcript.txt");
    expect(html).not.toContain("<video");
  });

  it("says nothing about lessons for a guide without one", () => {
    rows = [row("setup-agents")];
    expect(renderToStaticMarkup(<TutorialsAdmin />)).not.toContain("New video to review");
  });
});
