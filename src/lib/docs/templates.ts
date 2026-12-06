/**
 * The import templates in public/templates, with their header rows. src/lib/docs/docs.test.ts reads each file and
 * fails if a header here no longer matches it, so the documentation can't describe a template that changed.
 */
export const IMPORT_TEMPLATES = [
  { file: "selestial-clients.csv", what: "Clients and their service addresses", columns: ["Name", "Email", "Phone", "Street", "Unit", "City", "State", "ZIP", "Property type", "Frequency", "Notes"] },
  { file: "selestial-cleaners.csv", what: "Cleaners", columns: ["Name", "Type", "Phone", "Email", "Service areas", "Skills"] },
  { file: "selestial-appointments.csv", what: "Upcoming appointments, matched to clients you already have", columns: ["Client name", "Client email", "Client phone", "Service street", "Date", "Start time", "Duration", "Description", "Assigned to", "Job number"] },
  { file: "selestial-recurring.csv", what: "Recurring service", columns: ["Client name", "Client email", "Client phone", "Service street", "Frequency", "Start date", "End date", "Start time", "Duration", "Amount", "Description", "Job number"] },
  { file: "selestial-history.csv", what: "Invoices and service history", columns: ["Client name", "Client email", "Client phone", "Date", "Amount", "Invoice number", "Description", "Status"] },
] as const;
