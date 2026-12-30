/**
 * Applicant file reading under the routing policy (lib/recruiter/documentReading.ts `routedDocumentReader`),
 * with a stand-in for the model call: no test reaches a provider. The resume is synthetic.
 */
import { describe, expect, it } from "vitest";

import type { ModelEntry } from "../ai/registry";
import type { PolicyId } from "../ai/routing";
import { COMPLEX_TEXT_CHARS, readingSignals, routedDocumentReader, type RawFact, type RawReading, type ReaderInput, type ReaderOutcome } from "./documentReading";
import type { UsageMeter } from "../ai/meter";

const RESUME = `Jordan Sample
jordan.sample@example.com
Experience
Sparkle Homes, House Cleaner, Mar 2021 - Present
Deep cleaned kitchens and bathrooms in residential homes.
References
Pat Example, pat@example.com`;

const fact = (over: Partial<RawFact>): RawFact => ({ section: "contact", field: "name", value: "Jordan Sample", quote: "Jordan Sample", page: null, employer: null, title: null, start: null, end: null, ...over });
const reading = (facts: RawFact[], documentType = "resume"): RawReading => ({ documentType, sensitive: { isSensitive: false, kind: "none" }, legibility: "clear", pages: [], applicants: [{ facts }], otherPeople: [], unclear: [] });
const good = reading([fact({}), fact({ field: "email", value: "jordan.sample@example.com", quote: "jordan.sample@example.com" }), fact({ section: "cleaning", field: "residential", value: "Residential deep cleaning", quote: "Deep cleaned kitchens and bathrooms in residential homes." })]);
const invented = reading([fact({}), fact({ section: "skills", field: "certificate", value: "OSHA certified", quote: "OSHA 30-hour certified" }), fact({ section: "skills", field: "equipment", value: "Floor buffer", quote: "Operated floor buffers" })]);

const text: ReaderInput = { kind: "text", fileName: "resume.txt", text: RESUME };
const ROUTED = new Set<PolicyId>(["applicant_document_text", "applicant_document_scan"]);

function stub(answers: Record<string, ReaderOutcome>) {
  const seen: string[] = [];
  const call = async (_input: ReaderInput, _context: { role: string | null }, _meter: UsageMeter | undefined, entry: ModelEntry) => {
    seen.push(entry.model);
    return answers[entry.model] ?? { ok: false as const, state: "failed" as const, why: "The reading service didn't answer. Try again." };
  };
  return { seen, call };
}

describe("applicant file routed reading", () => {
  it("flag off: one reading on the advanced model, as before", async () => {
    const { seen, call } = stub({ "claude-opus-5-5": { ok: true, reading: good, byModel: true } });
    const out = await routedDocumentReader(call, text, { role: null }, undefined, new Set());
    expect(seen).toEqual(["claude-opus-5-5"]);
    expect(out.ok).toBe(true);
  });

  it("a text file starts on the economical model, and a reading whose quotes check out is kept", async () => {
    expect(readingSignals({ ok: true, reading: good, byModel: true }, RESUME)).toEqual([]);
    const { seen, call } = stub({ "claude-haiku-5-5": { ok: true, reading: good, byModel: true } });
    const out = await routedDocumentReader(call, text, { role: null }, undefined, ROUTED);
    expect(seen).toEqual(["claude-haiku-5-5"]);
    expect(out.ok && out.route).toContain("applicant_document_text:economical");
  });

  it("quotes that are not in the file escalate to the advanced model; facts are still checked against the file", async () => {
    expect(readingSignals({ ok: true, reading: invented, byModel: true }, RESUME)).toContain("unverified_quotes");
    const { seen, call } = stub({ "claude-haiku-5-5": { ok: true, reading: invented, byModel: true }, "claude-opus-5-5": { ok: true, reading: good, byModel: true } });
    const out = await routedDocumentReader(call, text, { role: null }, undefined, ROUTED);
    expect(seen).toEqual(["claude-haiku-5-5", "claude-opus-5-5"]);
    expect(out.ok && out.route).toContain("economical>advanced:unverified_quotes");
  });

  it("a resume read with no applicant facts at all is missing required information", () => {
    expect(readingSignals({ ok: true, reading: reading([]), byModel: true }, RESUME)).toContain("missing_required");
    // A certificate with nothing to record is not.
    expect(readingSignals({ ok: true, reading: reading([], "certificate"), byModel: true }, RESUME)).toEqual([]);
  });

  it("a refusal is final, and a sensitive file is never escalated", async () => {
    const { seen, call } = stub({ "claude-haiku-5-5": { ok: false, state: "refused", why: "This file couldn't be read." } });
    expect((await routedDocumentReader(call, text, { role: null }, undefined, ROUTED)).ok).toBe(false);
    expect(seen).toEqual(["claude-haiku-5-5"]);
    const sensitive: RawReading = { ...reading([]), sensitive: { isSensitive: true, kind: "tax" } };
    expect(readingSignals({ ok: true, reading: sensitive, byModel: true }, RESUME)).toEqual([]);
  });

  it("a cut-off or unusable answer escalates; a busy or unavailable service does not", () => {
    expect(readingSignals({ ok: false, state: "failed", why: "The reading came back unusable. Try again." }, RESUME)).toEqual(["schema_failure"]);
    expect(readingSignals({ ok: false, state: "failed", why: "This file is too long to read in one go. Add the pages that matter as a shorter file." }, RESUME)).toEqual(["truncated"]);
    expect(readingSignals({ ok: false, state: "failed", why: "Reading is busy right now. Try again in a minute." }, RESUME)).toEqual([]);
    expect(readingSignals({ ok: false, state: "not_available", why: "Reading files isn't available right now." }, RESUME)).toEqual([]);
  });

  it("PDFs and photos stay on the advanced model; long text starts there", async () => {
    const { seen, call } = stub({ "claude-opus-5-5": { ok: true, reading: good, byModel: true } });
    await routedDocumentReader(call, { kind: "pdf", fileName: "r.pdf", bytes: new Uint8Array([37, 80, 68, 70]) }, { role: null }, undefined, ROUTED);
    await routedDocumentReader(call, { kind: "text", fileName: "long.txt", text: `${RESUME}\n${"More history. ".repeat(Math.ceil(COMPLEX_TEXT_CHARS / 14))}` }, { role: null }, undefined, ROUTED);
    expect(seen).toEqual(["claude-opus-5-5", "claude-opus-5-5"]);
  });
});
