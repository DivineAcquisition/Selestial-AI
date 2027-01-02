/**
 * Reads Overture Maps' public release files (docs/prospector/08-five-views.md): which release is newest, which parts of its
 * files cover the areas asked for, and those rows. Only those parts are downloaded: a county is about 30 MB of 13 GB. Nothing
 * is sent but the request for the file, and no account is needed.
 */
import { parquetMetadataAsync, parquetReadObjects } from "hyparquet";
import { compressors } from "hyparquet-compressors";

const BUCKET = "https://overturemaps-us-west-2.s3.us-west-2.amazonaws.com/";
const COLUMNS = ["id", "confidence", "websites", "phones", "addresses", "names", "sources", "operating_status", "basic_category", "taxonomy", "bbox"];

async function get(url, init, tries = 4) {
  for (let i = 0; ; i += 1) {
    try {
      const response = await fetch(url, { ...init, signal: AbortSignal.timeout(60_000) });
      if (response.ok) return response;
      if (response.status < 500 && response.status !== 429) throw Object.assign(new Error(`Overture answered ${response.status}.`), { final: true });
      throw new Error(`Overture answered ${response.status}.`);
    } catch (error) {
      if (error.final || i >= tries - 1) throw error;
      await new Promise((resolve) => setTimeout(resolve, 500 * 2 ** i * (0.5 + Math.random())));
    }
  }
}

/** The newest release, as its folder names it ("2026-12-16.0"). */
export async function newestRelease() {
  const list = await (await get(`${BUCKET}?list-type=2&prefix=release/&delimiter=/`)).text();
  const releases = [...list.matchAll(/<Prefix>release\/(\d{4}-\d{2}-\d{2}\.\d+)\/<\/Prefix>/g)].map((match) => match[1]).sort();
  if (!releases.length) throw new Error("Overture listed no release.");
  return releases.at(-1);
}

/** The places files of a release, each opened once. `counter.bytes` is what was downloaded. */
export async function openRelease(release, counter = { bytes: 0 }) {
  if (!/^\d{4}-\d{2}-\d{2}\.\d+$/.test(release)) throw new Error(`Not a release: ${release}`);
  const list = await (await get(`${BUCKET}?list-type=2&prefix=release/${release}/theme=places/type=place/`)).text();
  const files = [...list.matchAll(/<Key>([^<]+\.parquet)<\/Key>.*?<Size>(\d+)<\/Size>/gs)].map((match) => ({ url: BUCKET + match[1], size: Number(match[2]) }));
  if (!files.length) throw new Error(`Overture has no places files for ${release}.`);
  return Promise.all(
    files.map(async ({ url, size }) => {
      const file = {
        byteLength: size,
        slice: async (from, to) => {
          const part = await (await get(url, { headers: { Range: `bytes=${from}-${(to ?? size) - 1}` } })).arrayBuffer();
          counter.bytes += part.byteLength;
          return part;
        },
      };
      const metadata = await parquetMetadataAsync(file, { initialFetchSize: 1 << 20 });
      let start = 0;
      const groups = metadata.row_groups.map((group) => {
        const from = start;
        start += Number(group.num_rows);
        const stats = (name) => group.columns.find((column) => column.meta_data.path_in_schema.join(".") === name)?.meta_data.statistics;
        const x = stats("bbox.xmin");
        const y = stats("bbox.ymin");
        // A part that doesn't say where it is has to be read.
        const box = x && y ? { west: x.min_value, east: x.max_value, south: y.min_value, north: y.max_value } : { west: -180, east: 180, south: -90, north: 90 };
        return { from, to: start, box };
      });
      return { file, metadata, groups };
    }),
  );
}

const touches = (a, b) => a.west <= b.east && a.east >= b.west && a.south <= b.north && a.north >= b.south;

/** Every record in the parts of the files that touch any of the boxes. A record outside them all can be among them: the caller checks. */
export async function* recordsIn(files, boxes) {
  for (const { file, metadata, groups } of files) {
    for (const group of groups) {
      if (!boxes.some((box) => touches(group.box, box))) continue;
      yield await parquetReadObjects({ file, metadata, compressors, rowStart: group.from, rowEnd: group.to, columns: COLUMNS });
    }
  }
}
