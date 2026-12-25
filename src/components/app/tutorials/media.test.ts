/**
 * The videos this site serves itself (public/tutorials): every file a tutorial names is there, nothing is left behind
 * from a replaced version, and the words an owner reads are the words the video says.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { TUTORIALS } from "../../../../convex/lib/tutorials/catalog";
import { LESSONS_FOR_REVIEW } from "../../../../convex/lib/tutorials/lessons";

const PUBLIC = join(process.cwd(), "public");
const ours = [...TUTORIALS.flatMap((row) => (row.media ? [{ id: row.id, media: row.media, words: row.transcript }] : [])), ...Object.entries(LESSONS_FOR_REVIEW).map(([id, row]) => ({ id, media: row.media, words: null }))].filter((row) => row.media.video.startsWith("/tutorials/"));

describe("Tutorial videos on this site", () => {
  it("have their video, poster, captions and transcript", () => {
    expect(ours.length).toBeGreaterThan(0);
    for (const { id, media, words } of ours) {
      for (const file of [media.video, media.poster, media.captions, media.transcript].filter((path) => path !== undefined)) expect(existsSync(join(PUBLIC, file)), `${id}: ${file}`).toBe(true);
      expect(readFileSync(join(PUBLIC, media.captions), "utf8"), id).toMatch(/^WEBVTT/);
      if (words && media.transcript) expect(readFileSync(join(PUBLIC, media.transcript), "utf8").trim(), id).toBe(words);
    }
  });

  it("leave no replaced version behind", () => {
    const used = new Set(ours.map((row) => row.media.video.split("/").slice(2, 4).join("/")));
    const there = readdirSync(join(PUBLIC, "tutorials")).flatMap((id) => readdirSync(join(PUBLIC, "tutorials", id)).map((version) => `${id}/${version}`));
    expect(there.filter((path) => !used.has(path))).toEqual([]);
  });
});
