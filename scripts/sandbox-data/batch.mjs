/**
 * Reads one generated batch (generate.py) and checks what each scenario input points at. validate.mjs checks the
 * files the way the migration does; this checks the relationships the loader relies on: an input's customer really
 * owns its property, its booking or visit is really theirs, and nobody who opted out is written to.
 * The batch is data. Nothing in it is ever run or followed.
 */
export const KINDS = ["customers", "properties", "cleaners", "recurring", "bookings", "history", "balances"];

/** One CSV as the generator writes it: a header, then rows, with quoted fields. */
export function readCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n") {
      row.push(field.replace(/\r$/, ""));
      rows.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  if (field || row.length) rows.push([...row, field]);
  const [header = [], ...body] = rows.filter((r) => r.some((value) => value !== ""));
  return body.map((r) => Object.fromEntries(header.map((name, i) => [name, r[i] ?? ""])));
}

export function batchOf(manifest, files, inputsText) {
  const rows = Object.fromEntries(KINDS.map((kind) => [kind, readCsv(files[kind])]));
  const inputs = inputsText.split("\n").filter(Boolean).map((line) => JSON.parse(line));
  const by = (list, id) => new Map(list.map((row) => [row[id], row]));
  return {
    manifest,
    files,
    rows,
    inputs,
    customers: by(rows.customers, "Customer ID"),
    properties: by(rows.properties, "Property ID"),
    cleaners: by(rows.cleaners, "Employee ID"),
    recurring: by(rows.recurring, "Recurring ID"),
    bookings: by(rows.bookings, "Booking ID"),
    history: by(rows.history, "Visit ID"),
  };
}

/** The name a customer row is imported under: a company's, or the person's. */
export const nameOf = (row) => row["Company name"] || row["Customer name"];
export const optedOut = (row) => /^(yes|true|y|1)$/i.test(row["Do not contact"].trim());

const REQUIRED = {
  "retention.review": ["customer", "property", "lastVisit", "service"],
  "dispatch.coverage": ["booking", "customer", "property"],
  "care.inbound": ["booking", "customer", "text"],
  "quality.review": ["visit", "property", "customer", "service", "focus"],
  "sales.inquiry": ["contact", "email", "service", "desiredDate", "postalCode", "frequency"],
  "prospector.target": ["business", "city", "state", "domain"],
  "recruiter.application": ["applicant", "email", "role", "days", "experienceMonths"],
  "marketing.brief": ["service", "goal", "city"],
};

/** Every reason this batch can't be loaded. Empty when every row and every relationship holds. */
export function batchProblems(batch) {
  const { manifest, rows, inputs, customers, properties, bookings, history } = batch;
  const ns = manifest.namespace;
  const out = [];
  const wrong = (where, words) => out.push(`${where}: ${words}`);
  if (!/^sb[a-z0-9]{8}$/.test(ns)) wrong("manifest", "the namespace is not one of the generator's");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(manifest.anchor)) wrong("manifest", "the anchor is not a date");
  for (const kind of KINDS) if (rows[kind].length !== manifest.csvRows[kind]) wrong(kind, `${rows[kind].length} rows, the manifest says ${manifest.csvRows[kind]}`);
  if (inputs.length !== manifest.agentInputs) wrong("agent-inputs", `${inputs.length} inputs, the manifest says ${manifest.agentInputs}`);
  const owns = (property, customer) => properties.get(property)?.["Customer ID"] === customer;
  for (const row of rows.properties) if (!customers.has(row["Customer ID"])) wrong(row["Property ID"], "its customer is not in the batch");
  for (const kind of ["recurring", "bookings", "history"])
    for (const row of rows[kind]) if (!owns(row["Property ID"], row["Customer ID"])) wrong(Object.values(row)[0], "its property does not belong to its customer");
  for (const row of rows.balances) if (!customers.has(row["Customer ID"])) wrong(row["Invoice number"], "its customer is not in the batch");
  const lastSeen = new Map();
  for (const row of rows.history) {
    const at = lastSeen.get(row["Property ID"]);
    if (!at || at < row["Completed date"]) lastSeen.set(row["Property ID"], row["Completed date"]);
  }
  const seen = new Set();
  for (const input of inputs) {
    const at = input.source;
    if (typeof at !== "string" || !at.startsWith(`${ns}-E`)) wrong(String(at), "the source is not in this namespace");
    if (seen.has(at)) wrong(at, "the source is used twice");
    seen.add(at);
    const required = REQUIRED[input.kind];
    if (!required) {
      wrong(at, `"${input.kind}" is not a kind of input`);
      continue;
    }
    for (const key of required) if (input[key] === undefined || input[key] === "") wrong(at, `${key} is missing`);
    if (!Number.isInteger(input.relativeDay) || input.relativeDay > 0) wrong(at, "relativeDay is not a day up to the anchor");
    if (input.email && !/^[^@\s]+@example\.invalid$/.test(input.email)) wrong(at, "the address is not a reserved .invalid one");
    if (input.domain && !input.domain.endsWith(".invalid")) wrong(at, "the domain is not a reserved .invalid one");
    if (input.customer && !customers.has(input.customer)) wrong(at, "its customer is not in the batch");
    if (input.property && !owns(input.property, input.customer)) wrong(at, "its property does not belong to its customer");
    if (input.booking) {
      const booking = bookings.get(input.booking);
      if (!booking) wrong(at, "its booking is not in the batch");
      else if (booking["Customer ID"] !== input.customer || (input.property && booking["Property ID"] !== input.property)) wrong(at, "its booking is another customer's or property's");
      else if (input.kind === "care.inbound" && !input.text.includes(booking["Booking date"])) wrong(at, "its message names another day than its booking");
    }
    if (input.visit) {
      const visit = history.get(input.visit);
      if (!visit) wrong(at, "its visit is not in the batch");
      else if (visit["Customer ID"] !== input.customer || visit["Property ID"] !== input.property) wrong(at, "its visit is another customer's or property's");
      else if (visit.Service !== input.service) wrong(at, "its visit was another service");
    }
    if (input.kind === "retention.review") {
      if (optedOut(customers.get(input.customer) ?? { "Do not contact": "" })) wrong(at, "its customer asked not to be contacted");
      if (lastSeen.get(input.property) !== input.lastVisit) wrong(at, "lastVisit is not the latest visit at its property");
    }
  }
  return out;
}
