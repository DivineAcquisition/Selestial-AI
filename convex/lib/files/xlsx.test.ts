/** Excel workbooks as people save them: dates, ZIP codes, prices, several sheets, and what other programs write. */
import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";

import { importFiles, listText, readableFile } from "../../../src/lib/app/spreadsheet";
import { parseCsv } from "../csv";
import { parseDay } from "../migration/rules";
import { excelDate, readWorkbook, toCsv, WorkbookError } from "./xlsx";

type Cell = string | number | { v: number; s: number } | null;
/** Cell styles: 0 plain, 1 Excel's own date, 2 a custom date and time, 3 ZIP, 4 money, 5 a duration, 6 words that hold date letters. */
const STYLES = `<styleSheet><numFmts count="5"><numFmt numFmtId="164" formatCode="[$-409]m/d/yy h:mm AM/PM;@"/><numFmt numFmtId="165" formatCode="00000"/><numFmt numFmtId="166" formatCode="&quot;$&quot;#,##0.00_);[Red]\\(&quot;$&quot;#,##0.00\\)"/><numFmt numFmtId="167" formatCode="[h]:mm"/><numFmt numFmtId="168" formatCode="0 &quot;days&quot;"/></numFmts><cellStyleXfs count="1"><xf numFmtId="14"/></cellStyleXfs><cellXfs count="7"><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="164"/><xf numFmtId="165"/><xf numFmtId="166"/><xf numFmtId="167"/><xf numFmtId="168"/></cellXfs></styleSheet>`;

function workbook(sheets: { name: string; rows: Cell[][]; hidden?: boolean }[], options: { prefix?: boolean; from1904?: boolean } = {}): Uint8Array<ArrayBuffer> {
  const strings: string[] = [];
  const x = (xml: string) => (options.prefix ? xml.replace(/<(\/?)(?=[a-zA-Z])/g, "<$1x:") : xml);
  const esc = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const files: Record<string, Uint8Array> = { "xl/styles.xml": strToU8(x(STYLES)) };
  sheets.forEach((sheet, n) => {
    const rows = sheet.rows.map((row, r) => `<row r="${r + 1}">${row.map((cell, c) => {
      const ref = `${String.fromCharCode(65 + c)}${r + 1}`;
      if (cell === null) return "";
      if (typeof cell === "string") return `<c r="${ref}" t="s"><v>${strings.push(cell) - 1}</v></c>`;
      return typeof cell === "number" ? `<c r="${ref}"><v>${cell}</v></c>` : `<c r="${ref}" s="${cell.s}"><v>${cell.v}</v></c>`;
    }).join("")}</row>`).join("");
    files[`xl/worksheets/sheet${n + 1}.xml`] = strToU8(x(`<worksheet><sheetData>${rows}</sheetData></worksheet>`));
  });
  files["xl/sharedStrings.xml"] = strToU8(x(`<sst>${strings.map((text) => `<si><t xml:space="preserve">${esc(text)}</t></si>`).join("")}</sst>`));
  files["xl/workbook.xml"] = strToU8(x(`<workbook><workbookPr${options.from1904 ? ' date1904="1"' : ""}/><sheets>${sheets.map((sheet, n) => `<sheet name="${esc(sheet.name)}" sheetId="${n + 1}" r:id="rId${n + 1}"${sheet.hidden ? ' state="hidden"' : ""}/>`).join("")}</sheets></workbook>`));
  files["xl/_rels/workbook.xml.rels"] = strToU8(`<Relationships>${sheets.map((_, n) => `<Relationship Id="rId${n + 1}" Target="worksheets/sheet${n + 1}.xml"/>`).join("")}</Relationships>`);
  return zipSync(files) as Uint8Array<ArrayBuffer>;
}

const VISITS: Cell[][] = [
  ["Client", "ZIP", "Date", "Start", "Price", "Hours", "Notice"],
  ["O'Neil & Sons", { v: 2139, s: 3 }, { v: 46450, s: 1 }, { v: 46450.375, s: 2 }, { v: 189.98999999999998, s: 4 }, { v: 0.125, s: 5 }, { v: 2, s: 6 }],
  ["Dana, Whitfield", { v: 78701, s: 3 }, null, null, 160],
];
const file = (bytes: Uint8Array<ArrayBuffer>, name: string) => new File([bytes], name);

describe("an Excel workbook", () => {
  it.each([["as Excel writes it", false], ["with every tag prefixed", true]])("reads what a person sees, %s", (_, prefix) => {
    const { sheets, hidden } = readWorkbook(workbook([{ name: "Visits", rows: VISITS }, { name: "Notes", rows: [["Private"]], hidden: true }], { prefix }));
    expect(hidden).toBe(1);
    expect(sheets).toEqual([{ name: "Visits", rows: [["Client", "ZIP", "Date", "Start", "Price", "Hours", "Notice"], ["O'Neil & Sons", "02139", "2027-03-04", "2027-03-04 09:00", "189.99", "03:00", "2"], ["Dana, Whitfield", "78701", "", "", "160"]] }]);
    // The day is one the import never has to ask about.
    expect(parseDay(sheets[0].rows[1][2], null)).toEqual({ day: "2027-03-04" });
  });

  it("counts from 1904 when the workbook says so", () => {
    expect(readWorkbook(workbook([{ name: "A", rows: [["Date"], [{ v: 44988, s: 1 }]] }], { from1904: true })).sheets[0].rows[1]).toEqual(["2027-03-04"]);
    expect(excelDate(46450)).toBe("2027-03-04");
  });

  it("comes back from CSV the same, with commas, quotes and empty cells", () => {
    const rows = [["Name", "Note", "Last"], ['Dana "D" Whitfield', "Gate, then door\nRing twice", ""], ["", "", ""], ["Lee", "", "x"]];
    expect(parseCsv(toCsv(rows))).toEqual([rows[0], rows[1], rows[3]]);
  });

  it("says what is wrong with one it can't open", () => {
    expect(() => readWorkbook(strToU8("not a zip"))).toThrow(WorkbookError);
    expect(() => readWorkbook(zipSync({ "word/document.xml": strToU8("<x/>") }))).toThrow(/isn't an Excel file/);
  });
});

describe("files chosen for an import", () => {
  it("become one CSV for each sheet with records", async () => {
    const made = await importFiles(file(workbook([{ name: "Clients", rows: [["Name"], ["Dana"], ["Lee"]] }, { name: "Read me", rows: [["Exported Dec 31"]] }, { name: "Visits", rows: VISITS }]), "export.xlsx"), 2000);
    expect(made.map((one) => one.name)).toEqual(["export - Clients.csv", "export - Visits.csv"]);
    expect(parseCsv(await made[1].text())[1].slice(0, 3)).toEqual(["O'Neil & Sons", "02139", "2027-03-04"]);
  });

  it("are split when a list is longer than one file may be, each part with the column names and no row lost", async () => {
    const csv = ["Name,Phone", ...Array.from({ length: 4500 }, (_, i) => `Client ${i + 1},512555${String(i).padStart(4, "0")}`)].join("\n");
    const parts = await importFiles(new File([csv], "clients.csv", { type: "text/csv" }), 2000);
    expect(parts.map((part) => part.name)).toEqual(["clients (1 of 3).csv", "clients (2 of 3).csv", "clients (3 of 3).csv"]);
    const tables = await Promise.all(parts.map(async (part) => parseCsv(await part.text())));
    for (const [header, ...rows] of tables) expect([header, rows.length <= 2000]).toEqual([["Name", "Phone"], true]);
    expect(tables.flatMap(([, ...rows]) => rows.map((row) => row[0]))).toEqual(Array.from({ length: 4500 }, (_, i) => `Client ${i + 1}`));
  });

  it("go up untouched when they already fit, and say what to do when they can't be read", async () => {
    const plain = new File(["Name\nDana"], "clients.csv", { type: "text/csv" });
    expect(await importFiles(plain, 2000)).toEqual([plain]);
    await expect(importFiles(new File(["x"], "old.xls"), 2000)).rejects.toThrow(/Save it as Excel \(\.xlsx\) or CSV/);
    await expect(listText(new File(["x"], "broken.xlsx"))).rejects.toThrow(/couldn't be opened/);
  });

  it("give a single list from the longest sheet, and a message every sheet under its name", async () => {
    const book = file(workbook([{ name: "Totals", rows: [["Total", 2]] }, { name: "Prices", rows: [["Service", "Price"], ["Deep clean", 260], ["Oven", 35]] }]), "prices.xlsx");
    expect(await listText(book)).toBe("Service,Price\nDeep clean,260\nOven,35");
    const sent = await readableFile(book);
    expect([sent.name, sent.type]).toEqual(["prices.xlsx", "text/csv"]);
    expect(await sent.text()).toBe("Sheet: Totals\nTotal,2\n\nSheet: Prices\nService,Price\nDeep clean,260\nOven,35");
  });
});
