/**
 * What new visit and Quality photos would cost a month in Convex file storage against Cloudflare R2
 * (docs/website/03-cloudflare-rollout.md §6). Every input is an assumption, named and printed with the answer.
 * Prices were read from each provider's pricing page on December 14, 2026; change them here when they change.
 *
 *   node scripts/r2-photo-cost.mjs                       the three standard scenarios
 *   node scripts/r2-photo-cost.mjs --companies 60 --photo-mb 0.6 --json
 *
 * It reads nothing and calls nothing.
 */

/** USD. Convex Professional, US regions. Included amounts are shared with everything else the team stores and serves. */
export const CONVEX = { storageIncludedGb: 100, storagePerGb: 0.03, egressIncludedGb: 50, egressPerGb: 0.12 };

/**
 * USD. R2 Standard. $0.0185 per GB-month is the rate for subscriptions from January 1, 2027, and for existing ones
 * from March 15, 2027 (before then, $0.015). Writes are Class A, reads Class B; egress is free.
 */
export const R2 = { storageFreeGb: 10, storagePerGb: 0.0185, classAFreeMillions: 1, classAPerMillion: 4.5, classBFreeMillions: 10, classBPerMillion: 0.36 };

/** The assumptions, each one a guess to be replaced by Selestial's own numbers. */
export const DEFAULTS = {
  companies: 25, // companies taking visit photos
  visitsPerCompany: 120, // visits a month per company
  photosPerVisit: 6, // before, after and checklist photos per visit
  photoMb: 3, // average stored size; phones' full-size JPEG or HEIC (no downscaling today)
  retentionMonths: 24, // how long a photo is kept
  viewsPerPhoto: 3, // full downloads a month per new photo: owner, Quality, customer report
  month: 12, // which month after launch to price (storage grows until retentionMonths)
  convexIncluded: true, // whether Convex's included storage and egress are still free for photos
};

export const SCENARIOS = {
  "today-ish (25 companies)": { ...DEFAULTS },
  "growth (200 companies)": { ...DEFAULTS, companies: 200 },
  "downscaled photos (200 companies, 0.6 MB)": { ...DEFAULTS, companies: 200, photoMb: 0.6 },
};

const round = (value, places = 2) => Math.round(value * 10 ** places) / 10 ** places;

/** Monthly cost of one scenario, in USD, with the volumes it was priced from. */
export function estimate(input = {}) {
  const a = { ...DEFAULTS, ...input };
  for (const [name, value] of Object.entries(a)) if (typeof value === "number" && (!Number.isFinite(value) || value < 0)) throw new Error(`${name} must be a number of zero or more.`);
  const photos = a.companies * a.visitsPerCompany * a.photosPerVisit;
  const newGb = (photos * a.photoMb) / 1000;
  const storedGb = newGb * Math.min(a.month, a.retentionMonths);
  const egressGb = newGb * a.viewsPerPhoto;
  const reads = photos * a.viewsPerPhoto;

  const convexStorage = Math.max(0, storedGb - (a.convexIncluded ? CONVEX.storageIncludedGb : 0)) * CONVEX.storagePerGb;
  const convexEgress = Math.max(0, egressGb - (a.convexIncluded ? CONVEX.egressIncludedGb : 0)) * CONVEX.egressPerGb;

  const r2Storage = Math.max(0, storedGb - R2.storageFreeGb) * R2.storagePerGb;
  // One PutObject per photo (a presigned PUT), one GetObject per view; a scanner or AI review read is one more.
  const r2Writes = Math.max(0, photos / 1e6 - R2.classAFreeMillions) * R2.classAPerMillion;
  const r2Reads = Math.max(0, reads / 1e6 - R2.classBFreeMillions) * R2.classBPerMillion;

  const convex = convexStorage + convexEgress;
  const r2 = r2Storage + r2Writes + r2Reads;
  return {
    assumptions: a,
    volumes: { photosPerMonth: photos, newGbPerMonth: round(newGb), storedGb: round(storedGb), egressGbPerMonth: round(egressGb), readsPerMonth: reads },
    convex: { storage: round(convexStorage), egress: round(convexEgress), total: round(convex) },
    r2: { storage: round(r2Storage), writes: round(r2Writes), reads: round(r2Reads), egress: 0, total: round(r2) },
    savingPerMonth: round(convex - r2),
  };
}

function parse(argv) {
  const input = {};
  const names = { "--companies": "companies", "--visits": "visitsPerCompany", "--photos": "photosPerVisit", "--photo-mb": "photoMb", "--retention": "retentionMonths", "--views": "viewsPerPhoto", "--month": "month" };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--no-included") input.convexIncluded = false;
    else if (names[argv[i]]) input[names[argv[i]]] = Number(argv[(i += 1)]);
  }
  return input;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const custom = args.some((arg) => arg.startsWith("--") && arg !== "--json");
  const rows = custom ? { custom: estimate(parse(args)) } : Object.fromEntries(Object.entries(SCENARIOS).map(([name, input]) => [name, estimate(input)]));
  if (args.includes("--json")) console.log(JSON.stringify(rows, null, 2));
  else
    for (const [name, row] of Object.entries(rows)) {
      console.log(`\n${name}`);
      console.log(`  ${row.volumes.photosPerMonth.toLocaleString()} photos/month, ${row.volumes.newGbPerMonth} GB new, ${row.volumes.storedGb} GB stored at month ${row.assumptions.month}, ${row.volumes.egressGbPerMonth} GB served`);
      console.log(`  Convex  $${row.convex.total}/month  (storage $${row.convex.storage}, egress $${row.convex.egress})`);
      console.log(`  R2      $${row.r2.total}/month  (storage $${row.r2.storage}, writes $${row.r2.writes}, reads $${row.r2.reads}, egress $0)`);
      console.log(`  R2 saves $${row.savingPerMonth}/month, before the work to build and run it`);
    }
}
