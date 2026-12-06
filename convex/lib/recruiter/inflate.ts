/**
 * Raw DEFLATE (RFC 1951) decoding, for the text part of a Word .docx. Small and synchronous so it runs in
 * Convex's default runtime, and it stops at `maxBytes`: a file that would inflate past the cap is refused,
 * not read (a zip bomb costs nothing). Tested against Node's zlib in documentFiles.test.ts.
 */

class Bits {
  at = 0;
  bit = 0;
  constructor(private readonly data: Uint8Array) {}
  read(count: number): number {
    let value = 0;
    for (let i = 0; i < count; i += 1) {
      if (this.at >= this.data.length) throw new Error("truncated");
      value |= ((this.data[this.at] >> this.bit) & 1) << i;
      this.bit += 1;
      if (this.bit === 8) {
        this.bit = 0;
        this.at += 1;
      }
    }
    return value;
  }
  align() {
    if (this.bit) {
      this.bit = 0;
      this.at += 1;
    }
  }
}

type Table = { counts: Uint16Array; symbols: Uint16Array };

function table(lengths: ArrayLike<number>): Table {
  const counts = new Uint16Array(16);
  for (let i = 0; i < lengths.length; i += 1) counts[lengths[i]] += 1;
  counts[0] = 0;
  const offsets = new Uint16Array(16);
  for (let i = 1; i < 16; i += 1) offsets[i] = offsets[i - 1] + counts[i - 1];
  const symbols = new Uint16Array(lengths.length);
  for (let i = 0; i < lengths.length; i += 1) if (lengths[i]) symbols[offsets[lengths[i]]++] = i;
  return { counts, symbols };
}

function decode(bits: Bits, t: Table): number {
  let code = 0;
  let first = 0;
  let index = 0;
  for (let len = 1; len < 16; len += 1) {
    code |= bits.read(1);
    const count = t.counts[len];
    if (code - first < count) return t.symbols[index + (code - first)];
    index += count;
    first += count;
    first <<= 1;
    code <<= 1;
  }
  throw new Error("bad code");
}

const LENGTH_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LENGTH_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

let fixed: { lit: Table; dist: Table } | null = null;
function fixedTables() {
  if (!fixed) {
    const lengths = new Uint8Array(288);
    lengths.fill(8, 0, 144);
    lengths.fill(9, 144, 256);
    lengths.fill(7, 256, 280);
    lengths.fill(8, 280, 288);
    fixed = { lit: table(lengths), dist: table(new Uint8Array(30).fill(5)) };
  }
  return fixed;
}

function dynamicTables(bits: Bits) {
  const hlit = bits.read(5) + 257;
  const hdist = bits.read(5) + 1;
  const hclen = bits.read(4) + 4;
  const codeLengths = new Uint8Array(19);
  for (let i = 0; i < hclen; i += 1) codeLengths[ORDER[i]] = bits.read(3);
  const codes = table(codeLengths);
  const lengths = new Uint8Array(hlit + hdist);
  for (let i = 0; i < hlit + hdist; ) {
    const sym = decode(bits, codes);
    if (sym < 16) lengths[i++] = sym;
    else {
      let repeat = 0;
      let value = 0;
      if (sym === 16) {
        if (i === 0) throw new Error("bad repeat");
        value = lengths[i - 1];
        repeat = 3 + bits.read(2);
      } else if (sym === 17) repeat = 3 + bits.read(3);
      else repeat = 11 + bits.read(7);
      if (i + repeat > hlit + hdist) throw new Error("bad lengths");
      while (repeat--) lengths[i++] = value;
    }
  }
  return { lit: table(lengths.subarray(0, hlit)), dist: table(lengths.subarray(hlit)) };
}

/** The inflated bytes. Throws when the data is damaged or would inflate past `maxBytes`. */
export function inflateRaw(data: Uint8Array, maxBytes: number): Uint8Array {
  const bits = new Bits(data);
  let out = new Uint8Array(Math.min(maxBytes, Math.max(1024, data.length * 4)));
  let size = 0;
  const ensure = (more: number) => {
    if (size + more > maxBytes) throw new Error("too large");
    if (size + more <= out.length) return;
    const next = new Uint8Array(Math.min(maxBytes, Math.max(out.length * 2, size + more)));
    next.set(out.subarray(0, size));
    out = next;
  };
  let last = 0;
  while (!last) {
    last = bits.read(1);
    const type = bits.read(2);
    if (type === 0) {
      bits.align();
      const at = bits.at;
      if (at + 4 > data.length) throw new Error("truncated");
      const len = data[at] | (data[at + 1] << 8);
      const nlen = data[at + 2] | (data[at + 3] << 8);
      if ((len ^ 0xffff) !== nlen) throw new Error("bad stored block");
      if (at + 4 + len > data.length) throw new Error("truncated");
      ensure(len);
      out.set(data.subarray(at + 4, at + 4 + len), size);
      size += len;
      bits.at = at + 4 + len;
      continue;
    }
    if (type === 3) throw new Error("bad block");
    const { lit, dist } = type === 1 ? fixedTables() : dynamicTables(bits);
    for (;;) {
      const sym = decode(bits, lit);
      if (sym < 256) {
        ensure(1);
        out[size++] = sym;
        continue;
      }
      if (sym === 256) break;
      const li = sym - 257;
      if (li >= 29) throw new Error("bad length");
      const length = LENGTH_BASE[li] + bits.read(LENGTH_EXTRA[li]);
      const di = decode(bits, dist);
      if (di >= 30) throw new Error("bad distance");
      const distance = DIST_BASE[di] + bits.read(DIST_EXTRA[di]);
      if (distance > size) throw new Error("bad distance");
      ensure(length);
      for (let i = 0; i < length; i += 1) {
        out[size] = out[size - distance];
        size += 1;
      }
    }
  }
  return out.slice(0, size);
}
