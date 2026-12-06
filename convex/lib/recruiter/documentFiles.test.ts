import { deflateRawSync } from "node:zlib";

import { describe, expect, test } from "vitest";

import { docx, jpeg, lockedOffice, pdf, png, text, zip } from "../../../tests/applicantFiles";
import { cleanText, docxText, pdfEncrypted, pdfTruncated, sniff, wordXmlText } from "./documentFiles";
import { inflateRaw } from "./inflate";

describe("inflateRaw", () => {
  test("matches zlib at every level, stored blocks included", () => {
    const sample = Buffer.from(Array.from({ length: 4000 }, (_, i) => `Line ${i}: cleaning résumé ${i % 7}\n`).join(""));
    for (const level of [0, 1, 6, 9]) expect(Buffer.from(inflateRaw(deflateRawSync(sample, { level }), 10_000_000)).equals(sample)).toBe(true);
  });
  test("refuses output past the cap and damaged data", () => {
    expect(() => inflateRaw(deflateRawSync(Buffer.alloc(2_000_000)), 1_000_000)).toThrow("too large");
    expect(() => inflateRaw(new Uint8Array([0xff, 0xff, 0xff]), 1000)).toThrow();
  });
});

describe("sniff", () => {
  test("decides the format from the bytes, not the name", () => {
    expect(sniff(pdf(["Maria"]), "resume.docx")).toMatchObject({ format: "pdf" });
    expect(sniff(docx(["Maria"]), "resume.pdf")).toMatchObject({ format: "docx" });
    expect(sniff(jpeg(), "certificate.png")).toMatchObject({ format: "jpg" });
    expect(sniff(png(), "x")).toMatchObject({ format: "png" });
    expect(sniff(text("Maria Lopez\nmaria@example.com"), "notes.txt")).toMatchObject({ format: "txt" });
  });
  test("refuses what isn't read, with plain words", () => {
    expect(sniff(new Uint8Array(), "a.pdf")).toMatchObject({ format: null, why: "This file is empty." });
    expect(sniff(lockedOffice(), "resume.docx")).toMatchObject({ format: null, why: expect.stringContaining("password-protected") });
    expect(sniff(zip({ "a.txt": "x" }), "files.zip")).toMatchObject({ format: null, why: expect.stringContaining("isn't a Word document") });
    expect(sniff(new Uint8Array([0x00, 0x01, 0x02, 0x03, 0x00]), "photo.heic")).toMatchObject({ format: null, why: expect.stringContaining("HEIC") });
    expect(sniff(new Uint8Array([0x7f, 0x45, 0x4c, 0x46, 0, 0, 0]), "run.exe")).toMatchObject({ format: null });
  });
});

describe("PDF checks", () => {
  test("encrypted and cut-off files are spotted before any reading", () => {
    expect(pdfEncrypted(pdf(["x"], { encrypted: true }))).toBe(true);
    expect(pdfEncrypted(pdf(["x"]))).toBe(false);
    expect(pdfTruncated(pdf(["x"], { truncated: true }))).toBe(true);
    expect(pdfTruncated(pdf(["x"]))).toBe(false);
  });
});

describe("docxText", () => {
  test("reads paragraphs in order", () => {
    const read = docxText(docx(["Maria Lopez", "maria@example.com", "Bright Homes — Housekeeper, Mar 2021 – Present"]), inflateRaw);
    expect(read).toEqual({ ok: true, text: "Maria Lopez\nmaria@example.com\nBright Homes — Housekeeper, Mar 2021 – Present" });
  });
  test("a damaged or locked Word file is refused", () => {
    expect(docxText(zip({ "word/other.xml": "x" }), inflateRaw)).toMatchObject({ ok: false });
    expect(docxText(zip({ "word/document.xml": "<w:document/>", EncryptedPackage: "x" }), inflateRaw)).toMatchObject({ ok: false, why: expect.stringContaining("password-protected") });
  });
  test("keeps visible text, tabs and breaks, and leaves out deleted text and field codes", () => {
    const xml = '<w:p><w:r><w:t xml:space="preserve">Maria </w:t><w:delText>Old Name</w:delText><w:t>Lopez &amp; Co</w:t><w:tab/><w:t>2021</w:t><w:br w:type="page"/><w:instrText xml:space="preserve"> HYPERLINK </w:instrText><w:t>Next</w:t></w:r></w:p><w:tbl><w:tc><w:p><w:t>A</w:t></w:p></w:tc></w:tbl>';
    expect(wordXmlText(xml)).toBe("Maria Lopez & Co\t2021\nNext\nA");
  });
  test("a file crafted with thousands of unclosed tags is read in linear time", () => {
    // 8 MB of opening tags with nothing closing them took minutes with patterns that crossed tags.
    for (const tag of ["<w:delText>", "<w:t>", "<w:instrText", "<w:br "]) {
      const xml = tag.repeat(Math.floor(8_000_000 / tag.length));
      const started = performance.now();
      wordXmlText(xml);
      expect(performance.now() - started).toBeLessThan(1500);
    }
  });
  test("control and invisible characters are removed from text", () => {
    expect(cleanText("a\u0000b​c\r\nd")).toBe("abc\nd");
  });
});
