#!/usr/bin/env node
/**
 * Panel performance fixture generator.
 *
 * Deterministically generates the two large fixtures used by
 * `src-tauri/tests/perf_profile.rs`:
 *
 *   .perf-fixtures/perf_50mb.cbz   ~50 MB comic archive, 52 pages @ 1600x2400
 *   .perf-fixtures/perf_300page.pdf 300-page US-Letter PDF with vector content
 *
 * Everything here is hand written on top of Node built-ins only (no npm
 * dependencies): the PNG encoder (IHDR/PLTE/IDAT/IEND + CRC32 table), the ZIP
 * container (local headers + central directory + EOCD) and the PDF writer
 * (objects + xref table + trailer).
 *
 * Usage:
 *   node scripts/gen-perf-fixtures.mjs
 *   node scripts/gen-perf-fixtures.mjs --dir D:/tmp/perf-fixtures
 *
 * Re-running deletes and recreates the target directory, and the byte-for-byte
 * output is identical every time (seeded PRNGs, fixed ZIP timestamps).
 */

import { closeSync, mkdirSync, openSync, rmSync, statSync, writeSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, '..');

/** Comic pages in the CBZ fixture (spec: ~40-60). */
const CBZ_PAGE_COUNT = 57;
/** Page resolution of the CBZ fixture: a realistic full-page comic scan. */
const PAGE_WIDTH = 1600;
const PAGE_HEIGHT = 2400;
/** Pages in the PDF fixture. */
const PDF_PAGE_COUNT = 300;
/** PDF page size: US Letter in PostScript points. */
const PDF_PAGE_W = 612;
const PDF_PAGE_H = 792;

// ---------------------------------------------------------------------------
// CRC32 (PNG chunks and ZIP entries). Table built by hand, no dependencies.
// ---------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

/**
 * Standard CRC-32 (IEEE 802.3). `crc` may be a running value.
 * @param {Buffer} buf
 * @param {number} [seed]
 * @returns {number} unsigned 32-bit CRC
 */
function crc32(buf, seed = 0) {
  let crc = (seed ^ 0xffffffff) >>> 0;
  for (let i = 0; i < buf.length; i += 1) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

// ---------------------------------------------------------------------------
// Seeded PRNGs
// ---------------------------------------------------------------------------

/**
 * mulberry32: small, fast, deterministic 32-bit PRNG.
 * @param {number} seed
 * @returns {() => number} float in [0, 1)
 */
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Fills a byte buffer with deterministic high-entropy noise using an
 * xorshift32 generator (4 bytes per step, so ~50 MB is generated in well under
 * a second). The result is incompressible, which is the point: the fixture has
 * to actually weigh ~50 MB on disk.
 * @param {Uint8Array} out
 * @param {number} seed
 * @returns {Uint8Array} the same buffer
 */
function fillNoise(out, seed) {
  const words = new Uint32Array(out.buffer, out.byteOffset, out.length >>> 2);
  let s = (seed >>> 0) || 0x9e3779b9;
  for (let i = 0; i < words.length; i += 1) {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    words[i] = s;
  }
  for (let i = words.length * 4; i < out.length; i += 1) {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    out[i] = s & 0xff;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Minimal PNG encoder (palette, 2 bits per pixel)
// ---------------------------------------------------------------------------

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/**
 * Builds one PNG chunk: length, type, payload, CRC over (type + payload).
 * @param {string} type four ASCII characters
 * @param {Buffer} payload
 * @returns {Buffer}
 */
function pngChunk(type, payload) {
  const typeBuf = Buffer.from(type, 'latin1');
  const out = Buffer.alloc(12 + payload.length);
  out.writeUInt32BE(payload.length, 0);
  typeBuf.copy(out, 4);
  payload.copy(out, 8);
  const crc = crc32(payload, crc32(typeBuf, 0));
  out.writeUInt32BE(crc >>> 0, 8 + payload.length);
  return out;
}

/** Four-colour ink/paper palette so decoded pages at least resemble comic art. */
const PAGE_PALETTE = Buffer.from([
  0xf4, 0xf0, 0xe6, // 0: paper
  0x1a, 0x1c, 0x24, // 1: ink black
  0x2f, 0x5d, 0x8f, // 2: panel blue
  0xc8, 0x52, 0x3c, // 3: spot red
]);

/**
 * Encodes a 1600x2400-ish 2bpp palette PNG whose pixel payload is
 * incompressible noise; a few border rows are painted with palette index 0 so
 * each page has visible paper margins.
 * @param {number} width
 * @param {number} height
 * @param {number} seed
 * @returns {Buffer} complete PNG file bytes
 */
function makeNoisePagePng(width, height, seed) {
  const rowBytes = Math.ceil((width * 2) / 8); // 2 bits per pixel
  const raw = Buffer.alloc(height * (rowBytes + 1));
  fillNoise(raw, seed);

  for (let y = 0; y < height; y += 1) {
    raw[y * (rowBytes + 1)] = 0; // filter: None (required for bit depth < 8)
  }

  // Paint alternating paper margins / gutter rows with palette index 0. Costs
  // a negligible amount of entropy but makes the fixture look like a page.
  const margin = Math.max(8, Math.round(height * 0.03));
  const paintRow = (y) => {
    const rowStart = y * (rowBytes + 1) + 1;
    raw.fill(0x00, rowStart, rowStart + rowBytes);
  };
  for (let y = 0; y < margin; y += 1) {
    paintRow(y);
    paintRow(height - 1 - y);
  }
  for (let y = margin; y < height - margin; y += 97) {
    paintRow(y); // horizontal panel gutters
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 2; // bit depth
  ihdr[9] = 3; // colour type: palette
  ihdr[10] = 0; // compression: deflate
  ihdr[11] = 0; // filter method: adaptive
  ihdr[12] = 0; // interlace: none

  return Buffer.concat([
    PNG_SIGNATURE,
    pngChunk('IHDR', ihdr),
    pngChunk('PLTE', PAGE_PALETTE),
    pngChunk('IDAT', deflateSync(raw, { level: 6 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

// ---------------------------------------------------------------------------
// Minimal ZIP writer (stored entries)
// ---------------------------------------------------------------------------

const ZIP_DOS_TIME = 0; // 00:00:00
const ZIP_DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1; // 2026-01-01

/**
 * Writes a stored (uncompressed) ZIP archive incrementally.
 */
class StoredZipWriter {
  /** @param {string} filePath */
  constructor(filePath) {
    this.fd = openSync(filePath, 'w');
    this.offset = 0;
    /** @type {{name: Buffer, crc: number, size: number, offset: number}[]} */
    this.entries = [];
  }

  /** @param {Buffer} buf */
  write(buf) {
    let written = 0;
    while (written < buf.length) {
      written += writeSync(this.fd, buf, written, buf.length - written);
    }
    this.offset += buf.length;
  }

  /**
   * @param {string} name archive-internal path (ASCII)
   * @param {Buffer} data
   */
  addStored(name, data) {
    const nameBuf = Buffer.from(name, 'latin1');
    const crc = crc32(data, 0);
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0); // local file header signature
    header.writeUInt16LE(20, 4); // version needed to extract
    header.writeUInt16LE(0, 6); // general purpose flags
    header.writeUInt16LE(0, 8); // method: stored
    header.writeUInt16LE(ZIP_DOS_TIME, 10);
    header.writeUInt16LE(ZIP_DOS_DATE, 12);
    header.writeUInt32LE(crc, 14);
    header.writeUInt32LE(data.length, 18); // compressed size
    header.writeUInt32LE(data.length, 22); // uncompressed size
    header.writeUInt16LE(nameBuf.length, 26);
    header.writeUInt16LE(0, 28); // extra field length

    const entryOffset = this.offset;
    this.write(header);
    this.write(nameBuf);
    this.write(data);
    this.entries.push({ name: nameBuf, crc, size: data.length, offset: entryOffset });
  }

  close() {
    const cdStart = this.offset;
    for (const entry of this.entries) {
      const cd = Buffer.alloc(46);
      cd.writeUInt32LE(0x02014b50, 0); // central directory header signature
      cd.writeUInt16LE(20, 4); // version made by
      cd.writeUInt16LE(20, 6); // version needed
      cd.writeUInt16LE(0, 8); // flags
      cd.writeUInt16LE(0, 10); // method: stored
      cd.writeUInt16LE(ZIP_DOS_TIME, 12);
      cd.writeUInt16LE(ZIP_DOS_DATE, 14);
      cd.writeUInt32LE(entry.crc, 16);
      cd.writeUInt32LE(entry.size, 20);
      cd.writeUInt32LE(entry.size, 24);
      cd.writeUInt16LE(entry.name.length, 28);
      cd.writeUInt16LE(0, 30); // extra length
      cd.writeUInt16LE(0, 32); // comment length
      cd.writeUInt16LE(0, 34); // disk number start
      cd.writeUInt16LE(0, 36); // internal attributes
      cd.writeUInt32LE(0, 38); // external attributes
      cd.writeUInt32LE(entry.offset, 42); // relative offset of local header
      this.write(cd);
      this.write(entry.name);
    }
    const cdSize = this.offset - cdStart;

    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0); // end of central directory signature
    eocd.writeUInt16LE(0, 4); // this disk
    eocd.writeUInt16LE(0, 6); // disk with central directory
    eocd.writeUInt16LE(this.entries.length, 8);
    eocd.writeUInt16LE(this.entries.length, 10);
    eocd.writeUInt32LE(cdSize, 12);
    eocd.writeUInt32LE(cdStart, 16);
    eocd.writeUInt16LE(0, 20); // comment length
    this.write(eocd);

    closeSync(this.fd);
  }
}

/**
 * Builds the ComicInfo.xml entry so the metadata path is exercised too.
 * @param {number} pageCount
 * @returns {Buffer}
 */
function makeComicInfoXml(pageCount) {
  const xml = `<?xml version="1.0" encoding="utf-8"?>
<ComicInfo>
  <Title>Panel Performance Fixture</Title>
  <Series>Panel Perf</Series>
  <Number>1</Number>
  <Volume>1</Volume>
  <Year>2026</Year>
  <Writer>Panel Contributors</Writer>
  <Publisher>Synthetic Press</Publisher>
  <PageCount>${pageCount}</PageCount>
  <Summary>Deterministic 50 MB fixture generated by scripts/gen-perf-fixtures.mjs for benchmark profiling. Synthetic content, not a real comic.</Summary>
  <Notes>Generated fixture: ${pageCount} pages, ${PAGE_WIDTH}x${PAGE_HEIGHT} palette PNGs with high-entropy payload.</Notes>
</ComicInfo>
`;
  return Buffer.from(xml, 'utf8');
}

/**
 * Generates the ~50 MB CBZ fixture.
 * @param {string} filePath
 * @returns {number} page count
 */
function generateCbz(filePath) {
  const zip = new StoredZipWriter(filePath);
  try {
    for (let i = 1; i <= CBZ_PAGE_COUNT; i += 1) {
      const png = makeNoisePagePng(PAGE_WIDTH, PAGE_HEIGHT, 0x5000 + i * 7919);
      zip.addStored(`page${i}.png`, png); // no zero padding: exercises natural sort
    }
    zip.addStored('ComicInfo.xml', makeComicInfoXml(CBZ_PAGE_COUNT));
  } finally {
    zip.close();
  }
  return CBZ_PAGE_COUNT;
}

// ---------------------------------------------------------------------------
// Minimal PDF writer (uncompressed, classic xref table + trailer)
// ---------------------------------------------------------------------------

/**
 * Escapes a string for a PDF literal string object.
 * @param {string} text
 * @returns {string}
 */
function pdfLiteral(text) {
  return text.replace(/[\\()]/g, (ch) => `\\${ch}`);
}

/**
 * Builds one page's content stream: paper background, ink frame, a handful of
 * filled/stroked panels, vector "balloons" (bezier curves) and text runs, so
 * pdfium has real rasterization and text-extraction work to do.
 * @param {number} pageIndex zero-based page index
 * @param {number} seed
 * @returns {string}
 */
function makePdfPageContent(pageIndex, seed) {
  const rng = mulberry32(seed);
  const round = (v) => Math.round(v * 100) / 100;
  const ops = [];

  // Paper background.
  ops.push('q', '0.96 0.95 0.91 rg', `0 0 ${PDF_PAGE_W} ${PDF_PAGE_H} re f`);

  const margin = 24;
  const gutter = 10;
  const cols = 2;
  const rows = 3;
  const panelW = (PDF_PAGE_W - margin * 2 - gutter * (cols - 1)) / cols;
  const panelH = (PDF_PAGE_H - margin * 2 - gutter * (rows - 1) - 30) / rows;

  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      const x = round(margin + col * (panelW + gutter));
      const y = round(PDF_PAGE_H - margin - 30 - (row + 1) * panelH - row * gutter);
      const shade = round(0.55 + rng() * 0.4);
      ops.push(`${round(shade)} ${round(shade * 0.98)} ${round(shade * 0.92)} rg`);
      ops.push(`${x} ${y} ${round(panelW)} ${round(panelH)} re f`);
      // Ink frame.
      ops.push('0.08 0.09 0.12 RG', '2 w', `${x} ${y} ${round(panelW)} ${round(panelH)} re S`);
      // Inner detail lines / speed lines.
      ops.push('0.15 0.16 0.2 RG', '0.8 w');
      const lines = 4 + Math.floor(rng() * 5);
      for (let l = 0; l < lines; l += 1) {
        const ly = round(y + 6 + ((panelH - 12) * l) / lines);
        ops.push(
          `${round(x + 6)} ${ly} m ${round(x + panelW - 6)} ${round(ly + (rng() - 0.5) * 10)} l S`,
        );
      }
      // Vector balloon (filled ellipse approximated with 4 bezier segments).
      const cx = round(x + panelW * (0.3 + rng() * 0.4));
      const cy = round(y + panelH * (0.3 + rng() * 0.4));
      const rx = round(panelW * 0.18);
      const ry = round(panelH * 0.12);
      const k = 0.5523;
      ops.push('1 1 1 rg', '0.2 0.2 0.25 RG', '1 w');
      ops.push(`${round(cx - rx)} ${cy} m`);
      ops.push(
        `${round(cx - rx)} ${round(cy + k * ry)} ${round(cx - k * rx)} ${round(cy + ry)} ${cx} ${round(cy + ry)} c`,
      );
      ops.push(
        `${round(cx + k * rx)} ${round(cy + ry)} ${round(cx + rx)} ${round(cy + k * ry)} ${round(cx + rx)} ${cy} c`,
      );
      ops.push(
        `${round(cx + rx)} ${round(cy - k * ry)} ${round(cx + k * rx)} ${round(cy - ry)} ${cx} ${round(cy - ry)} c`,
      );
      ops.push(
        `${round(cx - k * rx)} ${round(cy - ry)} ${round(cx - rx)} ${round(cy - k * ry)} ${round(cx - rx)} ${cy} c`,
      );
      ops.push('f S');
    }
  }

  // Header + caption text (also feeds pdfium's text extraction).
  ops.push('0.05 0.05 0.07 rg', 'BT', '/F1 18 Tf', `${margin} ${round(PDF_PAGE_H - 34)} Td`);
  ops.push(`(${pdfLiteral(`Panel Performance Fixture - page ${pageIndex + 1}`)}) Tj`, 'ET');
  ops.push('BT', '/F1 10 Tf', `${margin} 20 Td`);
  ops.push(
    `(${pdfLiteral(
      `Synthetic vector page ${pageIndex + 1} of ${PDF_PAGE_COUNT}; generated for rasterization benchmarks.`,
    )}) Tj`,
    'ET',
  );

  ops.push('Q');
  return `${ops.join('\n')}\n`;
}

/**
 * Generates the 300-page PDF fixture with a correct cross-reference table.
 * @param {string} filePath
 * @returns {number} page count
 */
function generatePdf(filePath) {
  /** @type {Buffer[]} */
  const parts = [];
  let offset = 0;
  /** @type {number[]} byte offset per object number (index 0 unused) */
  const offsets = [];

  /**
   * @param {Buffer} buf
   */
  const push = (buf) => {
    parts.push(buf);
    offset += buf.length;
  };

  /**
   * @param {number} objNum
   * @param {string} body
   */
  const pushObject = (objNum, body) => {
    offsets[objNum] = offset;
    push(Buffer.from(`${objNum} 0 obj\n${body}\nendobj\n`, 'latin1'));
  };

  // Header (with the conventional binary marker comment).
  push(Buffer.from('%PDF-1.7\n', 'latin1'));
  push(Buffer.from([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

  const pageObjNum = (i) => 4 + i * 2;
  const contentObjNum = (i) => 5 + i * 2;
  const totalObjects = 3 + PDF_PAGE_COUNT * 2;

  // 1: catalog, 2: page tree, 3: font.
  pushObject(1, '<< /Type /Catalog /Pages 2 0 R >>');

  const kids = [];
  for (let i = 0; i < PDF_PAGE_COUNT; i += 1) {
    kids.push(`${pageObjNum(i)} 0 R`);
  }
  pushObject(
    2,
    `<< /Type /Pages /Count ${PDF_PAGE_COUNT} /Kids [${kids.join(' ')}] >>`,
  );
  pushObject(
    3,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
  );

  for (let i = 0; i < PDF_PAGE_COUNT; i += 1) {
    pushObject(
      pageObjNum(i),
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PDF_PAGE_W} ${PDF_PAGE_H}] ` +
        `/Resources << /Font << /F1 3 0 R >> /ProcSet [/PDF /Text] >> ` +
        `/Contents ${contentObjNum(i)} 0 R >>`,
    );
    const stream = makePdfPageContent(i, 0x1000 + i * 2654435761);
    const streamBytes = Buffer.from(stream, 'latin1');
    offsets[contentObjNum(i)] = offset;
    push(
      Buffer.concat([
        Buffer.from(
          `${contentObjNum(i)} 0 obj\n<< /Length ${streamBytes.length} >>\nstream\n`,
          'latin1',
        ),
        streamBytes,
        Buffer.from('endstream\nendobj\n', 'latin1'),
      ]),
    );
  }

  const xrefOffset = offset;
  const xrefLines = [`xref`, `0 ${totalObjects + 1}`, '0000000000 65535 f '];
  for (let objNum = 1; objNum <= totalObjects; objNum += 1) {
    const objOffset = offsets[objNum];
    xrefLines.push(`${String(objOffset).padStart(10, '0')} 00000 n `);
  }
  push(Buffer.from(`${xrefLines.join('\n')}\n`, 'latin1'));
  push(
    Buffer.from(
      `trailer\n<< /Size ${totalObjects + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`,
      'latin1',
    ),
  );

  const fd = openSync(filePath, 'w');
  try {
    for (const part of parts) {
      let written = 0;
      while (written < part.length) {
        written += writeSync(fd, part, written, part.length - written);
      }
    }
  } finally {
    closeSync(fd);
  }
  return PDF_PAGE_COUNT;
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

/**
 * Parses `--dir <path>` from argv.
 * @param {string[]} argv
 * @returns {string} absolute output directory
 */
function parseOutputDir(argv) {
  let dir = path.join(REPO_ROOT, '.perf-fixtures');
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dir' || arg === '-d') {
      const next = argv[i + 1];
      if (!next || next.startsWith('-')) {
        throw new Error('--dir requires a path argument');
      }
      dir = path.resolve(next);
      i += 1;
    } else if (arg.startsWith('--dir=')) {
      dir = path.resolve(arg.slice('--dir='.length));
    } else if (arg === '--help' || arg === '-h') {
      console.log('Usage: node scripts/gen-perf-fixtures.mjs [--dir <path>]');
      process.exit(0);
    } else {
      throw new Error(`unrecognized argument: ${arg}`);
    }
  }
  return dir;
}

/**
 * Formats a byte count as decimal MB and binary MiB.
 * @param {number} bytes
 * @returns {string}
 */
function formatMb(bytes) {
  return `${(bytes / 1e6).toFixed(2)} MB (${(bytes / (1024 * 1024)).toFixed(2)} MiB)`;
}

function main() {
  const outDir = parseOutputDir(process.argv.slice(2));
  const startedAt = Date.now();

  console.log(`Panel performance fixtures -> ${outDir}`);
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });

  const cbzPath = path.join(outDir, 'perf_50mb.cbz');
  const pdfPath = path.join(outDir, 'perf_300page.pdf');

  console.log(
    `Generating ${CBZ_PAGE_COUNT} pages of ${PAGE_WIDTH}x${PAGE_HEIGHT} high-entropy PNG at 2bpp...`,
  );
  const cbzPages = generateCbz(cbzPath);

  console.log(`Generating ${PDF_PAGE_COUNT}-page US Letter vector PDF...`);
  const pdfPages = generatePdf(pdfPath);

  const cbzSize = statSync(cbzPath).size;
  const pdfSize = statSync(pdfPath).size;
  const elapsed = ((Date.now() - startedAt) / 1000).toFixed(1);

  console.log('');
  console.log('Generated:');
  console.log(`  ${cbzPath}`);
  console.log(`    ${cbzPages} pages, ${formatMb(cbzSize)} (${cbzSize} bytes)`);
  console.log(`  ${pdfPath}`);
  console.log(`    ${pdfPages} pages, ${formatMb(pdfSize)} (${pdfSize} bytes)`);
  console.log('');
  console.log(`Total: ${formatMb(cbzSize + pdfSize)} in ${elapsed}s`);
}

try {
  main();
} catch (err) {
  console.error(`gen-perf-fixtures failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
}
