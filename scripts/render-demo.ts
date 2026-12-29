import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Resvg } from "@resvg/resvg-js";

// ── Terminal geometry & Grasshopper dark theme ────────────────────────────────
const COLS = 112;
const ROWS = 37;
const FONT_SIZE = 12.5;
const CELL_W = 7.6;
const CELL_H = 16;
const PAD_X = 20;
const PAD_Y = 13;
const TITLE_H = 34;
const PROGRESS_H = 3;
const MARGIN = 4;

const WIN_W = Math.round(COLS * CELL_W + PAD_X * 2);
const WIN_H = Math.round(TITLE_H + ROWS * CELL_H + PAD_Y * 2 + PROGRESS_H);
const IMG_W = WIN_W + MARGIN * 2;
const IMG_H = WIN_H + MARGIN * 2;

const BG_BODY = "#121612";
const BG_TITLE = "#191f19";
const BORDER_COL = "#2c362c";
const FG_DEFAULT = "#dde7dc";
const FG_MUTED = "#6d7d6c";
const CURSOR_COL = "#7CB518";

// ── Font discovery (prefer CommitMono/Menlo/SF Mono, cross-platform fallback) ─
function findMonospaceFonts(): { files: string[]; family: string } {
  const home = process.env.HOME ?? "";
  const candidates: { family: string; files: string[] }[] = [
    {
      family: "CommitMono Nerd Font Mono",
      files: [
        join(home, "Library/Fonts/CommitMonoNerdFontMono-Regular.otf"),
        join(home, "Library/Fonts/CommitMonoNerdFontMono-Bold.otf"),
        join(home, "Library/Fonts/CommitMonoNerdFontMono-Italic.otf"),
      ],
    },
    { family: "Menlo", files: ["/System/Library/Fonts/Menlo.ttc"] },
    { family: "SF Mono", files: ["/System/Library/Fonts/SFNSMono.ttf"] },
    {
      family: "DejaVu Sans Mono",
      files: [
        "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf",
      ],
    },
    {
      family: "Liberation Mono",
      files: [
        "/usr/share/fonts/truetype/liberation/LiberationMono-Regular.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationMono-Bold.ttf",
      ],
    },
  ];
  for (const cand of candidates) {
    const existing = cand.files.filter(f => existsSync(f));
    if (existing.length > 0) return { files: existing, family: cand.family };
  }
  return { files: [], family: "monospace" };
}

const FONT = findMonospaceFonts();

// Inline SVG snippet for the grasshopper icon (replaces the 🦗 emoji cleanly)
const GRASSHOPPER_INNER_SVG = readFileSync(new URL("../assets/grasshopper.svg", import.meta.url), "utf8")
  .replace(/^<svg[^>]*>/, "")
  .replace(/<\/svg>\s*$/, "")
  .replace(/<title>[\s\S]*?<\/title>/, "")
  .replace(/<desc>[\s\S]*?<\/desc>/, "");

// ── Virtual terminal & ANSI SGR parser ────────────────────────────────────────
interface Cell {
  ch: string;
  fg: string;
  bold: boolean;
  dim: boolean;
  italic: boolean;
}

const ANSI_16: Record<number, string> = {
  30: "#242c24", 31: "#E63946", 32: "#7CB518", 33: "#D4A373",
  34: "#52B69A", 35: "#b388eb", 36: "#52B69A", 37: "#dde7dc",
  90: "#6d7d6c", 91: "#ff6b6b", 92: "#B5E48C", 93: "#F4A259",
  94: "#76c893", 95: "#d0a9f5", 96: "#99D98C", 97: "#f4f8f3",
};

function ansi256ToHex(n: number): string {
  if (n < 16) {
    const keys = [30, 31, 32, 33, 34, 35, 36, 37, 90, 91, 92, 93, 94, 95, 96, 97];
    return ANSI_16[keys[n]!] ?? FG_DEFAULT;
  }
  if (n >= 232) {
    const v = (8 + (n - 232) * 10).toString(16).padStart(2, "0");
    return `#${v}${v}${v}`;
  }
  const idx = n - 16;
  const levels = [0, 95, 135, 175, 215, 255];
  const r = levels[Math.floor(idx / 36)]!;
  const g = levels[Math.floor((idx % 36) / 6)]!;
  const b = levels[idx % 6]!;
  return `#${r.toString(16).padStart(2, "0")}${g.toString(16).padStart(2, "0")}${b.toString(16).padStart(2, "0")}`;
}

function hex(n: number): string {
  return Math.max(0, Math.min(255, n)).toString(16).padStart(2, "0");
}

class Terminal {
  grid: Cell[][];
  row = 0;
  col = 0;
  fg = FG_DEFAULT;
  bold = false;
  dim = false;
  italic = false;

  constructor(readonly cols = COLS, readonly rows = ROWS) {
    this.grid = this.emptyGrid();
  }

  private blankCell(): Cell {
    return { ch: " ", fg: FG_DEFAULT, bold: false, dim: false, italic: false };
  }

  private emptyGrid(): Cell[][] {
    return Array.from({ length: this.rows }, () => Array.from({ length: this.cols }, () => this.blankCell()));
  }

  clear(): void {
    this.grid = this.emptyGrid();
    this.row = 0;
    this.col = 0;
  }

  private newline(): void {
    this.col = 0;
    if (this.row + 1 < this.rows) {
      this.row++;
    } else {
      this.grid.shift();
      this.grid.push(Array.from({ length: this.cols }, () => this.blankCell()));
    }
  }

  private applySgr(params: number[]): void {
    const codes = params.length === 0 ? [0] : params;
    for (let i = 0; i < codes.length; i++) {
      const c = codes[i]!;
      if (c === 0) { this.fg = FG_DEFAULT; this.bold = false; this.dim = false; this.italic = false; }
      else if (c === 1) this.bold = true;
      else if (c === 2) this.dim = true;
      else if (c === 3) this.italic = true;
      else if (c === 22) { this.bold = false; this.dim = false; }
      else if (c === 23) this.italic = false;
      else if (c === 39) this.fg = FG_DEFAULT;
      else if (ANSI_16[c]) this.fg = ANSI_16[c]!;
      else if (c === 38 && codes[i + 1] === 5 && codes[i + 2] !== undefined) {
        this.fg = ansi256ToHex(codes[i + 2]!);
        i += 2;
      } else if (c === 38 && codes[i + 1] === 2 && codes[i + 4] !== undefined) {
        this.fg = `#${hex(codes[i + 2]!)}${hex(codes[i + 3]!)}${hex(codes[i + 4]!)}`;
        i += 4;
      }
    }
  }

  write(text: string): void {
    const chars = [...text];
    for (let i = 0; i < chars.length; i++) {
      const ch = chars[i]!;
      if (ch === "\x1b" && chars[i + 1] === "[") {
        let j = i + 2;
        let seq = "";
        while (j < chars.length && !/[A-Za-z]/.test(chars[j]!)) seq += chars[j++];
        const final = chars[j];
        i = j;
        if (final === "m") {
          const nums = seq === "" ? [0] : seq.split(";").map(s => Number(s || "0"));
          this.applySgr(nums);
        } else if (final === "J" && seq === "2") {
          this.clear();
        } else if (final === "H" && seq === "") {
          this.row = 0;
          this.col = 0;
        }
        continue;
      }
      if (ch === "\r") { this.col = 0; continue; }
      if (ch === "\n") { this.newline(); continue; }
      if (this.col >= this.cols) this.newline();
      if (ch === "🦗") {
        // Wide emoji occupies 2 columns cleanly.
        this.grid[this.row]![this.col] = { ch: "🦗", fg: this.fg, bold: this.bold, dim: this.dim, italic: this.italic };
        this.col++;
        if (this.col < this.cols) {
          this.grid[this.row]![this.col] = { ch: "", fg: this.fg, bold: false, dim: false, italic: false };
          this.col++;
        }
        continue;
      }
      this.grid[this.row]![this.col] = { ch, fg: this.fg, bold: this.bold, dim: this.dim, italic: this.italic };
      this.col++;
    }
  }

  snapshot(): { grid: Cell[][]; row: number; col: number } {
    return {
      grid: this.grid.map(line => line.map(cell => ({ ...cell }))),
      row: this.row,
      col: this.col,
    };
  }
}

// ── Asciinema v2 recorder + SVG terminal renderer ─────────────────────────────
interface CastEvent { time: number; data: string }
interface FrameSpec { snap: { grid: Cell[][]; row: number; col: number }; delayCs: number; cursor: boolean; progress: number }

function escapeXml(s: string): string {
  return s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

function blendDim(hexColor: string, bgHex: string, factor = 0.56): string {
  const p = (h: string) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)] as const;
  const [r1, g1, b1] = p(hexColor);
  const [r2, g2, b2] = p(bgHex);
  return `#${hex(Math.round(r1 * factor + r2 * (1 - factor)))}${hex(Math.round(g1 * factor + g2 * (1 - factor)))}${hex(Math.round(b1 * factor + b2 * (1 - factor)))}`;
}

function renderSvgFrame(frame: FrameSpec): string {
  const ox = MARGIN;
  const oy = MARGIN;
  const contentX = ox + PAD_X;
  const contentY = oy + TITLE_H + PAD_Y;
  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${IMG_W}" height="${IMG_H}" viewBox="0 0 ${IMG_W} ${IMG_H}">`,
    `<defs><clipPath id="win"><rect x="${ox}" y="${oy}" width="${WIN_W}" height="${WIN_H}" rx="10" ry="10"/></clipPath></defs>`,
    `<g clip-path="url(#win)">`,
    `<rect x="${ox}" y="${oy}" width="${WIN_W}" height="${WIN_H}" fill="${BG_BODY}"/>`,
    `<rect x="${ox}" y="${oy}" width="${WIN_W}" height="${TITLE_H}" fill="${BG_TITLE}"/>`,
    `<line x1="${ox}" y1="${oy + TITLE_H}" x2="${ox + WIN_W}" y2="${oy + TITLE_H}" stroke="${BORDER_COL}" stroke-width="1"/>`,
    // Window controls
    `<circle cx="${ox + 18}" cy="${oy + 17}" r="5.5" fill="#e06c75"/>`,
    `<circle cx="${ox + 36}" cy="${oy + 17}" r="5.5" fill="#e5c07b"/>`,
    `<circle cx="${ox + 54}" cy="${oy + 17}" r="5.5" fill="#7CB518"/>`,
    `<text x="${ox + WIN_W / 2}" y="${oy + 21}" text-anchor="middle" font-family="${escapeXml(FONT.family)}, monospace" font-size="11.5" fill="${FG_MUTED}">ghop — terminal mentor</text>`,
  ];

  // Render terminal lines
  for (let r = 0; r < ROWS; r++) {
    const line = frame.snap.grid[r]!;
    const yTop = contentY + r * CELL_H;
    const yBase = yTop + 13.5;

    // Group contiguous text spans of identical style (rendering blocks & icons cleanly)
    let c = 0;
    while (c < COLS) {
      const cell = line[c]!;
      if (cell.ch === "" || cell.ch === " ") { c++; continue; }
      const color = cell.dim ? blendDim(cell.fg, BG_BODY) : cell.fg;

      // Pixel-perfect bar glyphs
      if (cell.ch === "█" || cell.ch === "░") {
        let end = c + 1;
        while (end < COLS && line[end]!.ch === cell.ch && line[end]!.fg === cell.fg && line[end]!.dim === cell.dim) end++;
        const x = contentX + c * CELL_W;
        const w = (end - c) * CELL_W;
        const fill = cell.ch === "█" ? color : "#263026";
        parts.push(`<rect x="${x}" y="${yTop + 3}" width="${w}" height="12" rx="1" fill="${fill}"/>`);
        c = end;
        continue;
      }

      // Vertical bar for code/change previews
      if (cell.ch === "│") {
        const x = contentX + c * CELL_W + 3;
        parts.push(`<rect x="${x}" y="${yTop}" width="2" height="${CELL_H}" fill="${color}"/>`);
        c++;
        continue;
      }

      // Crisp inline grasshopper vector icon
      if (cell.ch === "🦗") {
        const x = contentX + c * CELL_W - 2;
        const y = yTop - 1;
        const scale = 20 / 512;
        parts.push(`<g transform="translate(${x}, ${y}) scale(${scale.toFixed(5)})">${GRASSHOPPER_INNER_SVG}</g>`);
        c += 2;
        continue;
      }

      // Collect contiguous styled run
      let end = c + 1;
      let text = cell.ch;
      while (end < COLS) {
        const next = line[end]!;
        if (next.ch === "" || next.ch === "█" || next.ch === "░" || next.ch === "│" || next.ch === "🦗") break;
        if (next.ch !== " " && (next.fg !== cell.fg || next.bold !== cell.bold || next.dim !== cell.dim || next.italic !== cell.italic)) break;
        // Stop splitting on trailing spaces only if style changes right after
        if (next.ch === " ") {
          // Peek ahead: keep single/double spaces inside same styled run
          let peek = end;
          while (peek < COLS && line[peek]!.ch === " ") peek++;
          if (peek >= COLS) break;
          const after = line[peek]!;
          if (after.ch === "█" || after.ch === "░" || after.ch === "│" || after.ch === "🦗"
            || after.fg !== cell.fg || after.bold !== cell.bold || after.dim !== cell.dim || after.italic !== cell.italic) break;
        }
        text += next.ch;
        end++;
      }
      const x = contentX + c * CELL_W;
      const weight = cell.bold ? ' font-weight="bold"' : "";
      const style = cell.italic ? ' font-style="italic"' : "";
      parts.push(`<text x="${x}" y="${yBase}" xml:space="preserve" font-family="${escapeXml(FONT.family)}, monospace" font-size="${FONT_SIZE}" fill="${color}"${weight}${style}>${escapeXml(text)}</text>`);
      c = end;
    }
  }

  // Block cursor
  if (frame.cursor) {
    const cx = contentX + Math.min(frame.snap.col, COLS - 1) * CELL_W;
    const cy = contentY + frame.snap.row * CELL_H + 2;
    parts.push(`<rect x="${cx}" y="${cy}" width="${CELL_W}" height="${CELL_H - 3}" rx="1.5" fill="${CURSOR_COL}" fill-opacity="0.88"/>`);
  }

  // Subtle asciinema-style playback progress bar along bottom edge
  const py = oy + WIN_H - PROGRESS_H;
  parts.push(`<rect x="${ox}" y="${py}" width="${WIN_W}" height="${PROGRESS_H}" fill="#1b221b"/>`);
  parts.push(`<rect x="${ox}" y="${py}" width="${Math.max(2, Math.round(WIN_W * frame.progress))}" height="${PROGRESS_H}" fill="${CURSOR_COL}"/>`);

  parts.push(`</g>`);
  parts.push(`<rect x="${ox + 0.5}" y="${oy + 0.5}" width="${WIN_W - 1}" height="${WIN_H - 1}" rx="10" ry="10" fill="none" stroke="${BORDER_COL}" stroke-width="1"/>`);
  parts.push(`</svg>`);
  return parts.join("");
}

// ── Median-cut 255-color palette + fast GIF89a LZW encoder ────────────────────
const TRANSPARENT_INDEX = 255;

type Rgb = [number, number, number];

function buildPalette(frames: Uint8Array[]): { palette: Rgb[]; lookup: (r: number, g: number, b: number) => number } {
  const counts = new Map<number, number>();
  for (const rgba of frames) {
    for (let i = 0; i < rgba.length; i += 4) {
      if (rgba[i + 3]! < 128) continue;
      const key = (rgba[i]! << 16) | (rgba[i + 1]! << 8) | rgba[i + 2]!;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }

  // Always reserve exact terminal background & primary theme colors first.
  const fixed: Rgb[] = [
    [0x12, 0x16, 0x12], [0x19, 0x1f, 0x19], [0x2c, 0x36, 0x2c], [0xdd, 0xe7, 0xdc],
    [0x7c, 0xb5, 0x18], [0x4f, 0x77, 0x2d], [0xb5, 0xe4, 0x8c], [0x99, 0xd9, 0x8c],
    [0x52, 0xb6, 0x9a], [0xd4, 0xa3, 0x73], [0xf4, 0xa2, 0x59], [0xe6, 0x39, 0x46],
    [0x6d, 0x7d, 0x6c], [0xe0, 0x6c, 0x75], [0xe5, 0xc0, 0x7b], [0x26, 0x30, 0x26],
  ];

  interface Entry { r: number; g: number; b: number; w: number }
  const entries: Entry[] = [...counts].map(([k, w]) => ({ r: (k >> 16) & 255, g: (k >> 8) & 255, b: k & 255, w }));

  const targetDynamic = 255 - fixed.length;
  const buckets: Entry[][] = entries.length ? [entries] : [];
  while (buckets.length < targetDynamic) {
    let bestIdx = -1;
    let bestSpan = -1;
    let bestCh: "r" | "g" | "b" = "r";
    for (let i = 0; i < buckets.length; i++) {
      const b = buckets[i]!;
      if (b.length <= 1) continue;
      let rMin = 255, rMax = 0, gMin = 255, gMax = 0, bMin = 255, bMax = 0;
      for (const e of b) {
        if (e.r < rMin) rMin = e.r; if (e.r > rMax) rMax = e.r;
        if (e.g < gMin) gMin = e.g; if (e.g > gMax) gMax = e.g;
        if (e.b < bMin) bMin = e.b; if (e.b > bMax) bMax = e.b;
      }
      const rSpan = rMax - rMin, gSpan = gMax - gMin, bSpan = bMax - bMin;
      const span = Math.max(rSpan, gSpan, bSpan);
      if (span > bestSpan) {
        bestSpan = span;
        bestIdx = i;
        bestCh = gSpan >= rSpan && gSpan >= bSpan ? "g" : rSpan >= bSpan ? "r" : "b";
      }
    }
    if (bestIdx < 0 || bestSpan <= 0) break;
    const bucket = buckets.splice(bestIdx, 1)[0]!;
    bucket.sort((a, b) => a[bestCh] - b[bestCh]);
    const mid = Math.max(1, Math.floor(bucket.length / 2));
    buckets.push(bucket.slice(0, mid), bucket.slice(mid));
  }

  const palette: Rgb[] = [...fixed];
  for (const bucket of buckets) {
    let rSum = 0, gSum = 0, bSum = 0, wSum = 0;
    for (const e of bucket) { rSum += e.r * e.w; gSum += e.g * e.w; bSum += e.b * e.w; wSum += e.w; }
    palette.push([Math.round(rSum / wSum), Math.round(gSum / wSum), Math.round(bSum / wSum)]);
  }
  while (palette.length < 256) palette.push([0, 0, 0]);

  const cache = new Map<number, number>();
  const lookup = (r: number, g: number, b: number): number => {
    const key = (r << 16) | (g << 8) | b;
    const hit = cache.get(key);
    if (hit !== undefined) return hit;
    let best = 0;
    let bestDist = Infinity;
    for (let i = 0; i < TRANSPARENT_INDEX; i++) {
      const c = palette[i]!;
      const dr = r - c[0], dg = g - c[1], db = b - c[2];
      const dist = dr * dr * 2 + dg * dg * 4 + db * db;
      if (dist < bestDist) {
        bestDist = dist;
        best = i;
        if (dist === 0) break;
      }
    }
    cache.set(key, best);
    return best;
  };
  return { palette, lookup };
}

function lzwEncode(indices: Uint8Array): Uint8Array {
  const minCodeSize = 8;
  const clearCode = 1 << minCodeSize; // 256
  const eoiCode = clearCode + 1;      // 257
  let codeSize = minCodeSize + 1;     // 9
  let nextCode = eoiCode + 1;         // 258
  const dict = new Map<number, number>();

  const out: number[] = [];
  let bitBuf = 0;
  let bitCount = 0;
  const emit = (code: number) => {
    bitBuf |= code << bitCount;
    bitCount += codeSize;
    while (bitCount >= 8) {
      out.push(bitBuf & 0xff);
      bitBuf >>= 8;
      bitCount -= 8;
    }
  };

  emit(clearCode);
  if (indices.length > 0) {
    let prefix = indices[0]!;
    for (let i = 1; i < indices.length; i++) {
      const suffix = indices[i]!;
      const key = (prefix << 8) | suffix;
      const hit = dict.get(key);
      if (hit !== undefined) {
        prefix = hit;
      } else {
        emit(prefix);
        if (nextCode < 4096) {
          dict.set(key, nextCode++);
          if (nextCode > (1 << codeSize) && codeSize < 12) codeSize++;
        } else {
          emit(clearCode);
          dict.clear();
          codeSize = minCodeSize + 1;
          nextCode = eoiCode + 1;
        }
        prefix = suffix;
      }
    }
    emit(prefix);
  }
  emit(eoiCode);
  if (bitCount > 0) out.push(bitBuf & 0xff);

  // Pack into GIF sub-blocks (max 255 bytes each) + terminator
  const blocks: number[] = [minCodeSize];
  for (let i = 0; i < out.length; i += 255) {
    const size = Math.min(255, out.length - i);
    blocks.push(size);
    for (let j = 0; j < size; j++) blocks.push(out[i + j]!);
  }
  blocks.push(0);
  return Uint8Array.from(blocks);
}

function encodeGif(width: number, height: number, frames: { rgba: Uint8Array; delayCs: number }[]): Uint8Array {
  const { palette, lookup } = buildPalette(frames.map(f => f.rgba));
  const chunks: Uint8Array[] = [];
  const push = (bytes: number[] | Uint8Array) => chunks.push(bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes));
  const u16 = (n: number) => [n & 0xff, (n >> 8) & 0xff];

  // Header + Logical Screen Descriptor
  push(Buffer.from("GIF89a", "ascii"));
  push([...u16(width), ...u16(height), 0xf7, 0x00, 0x00]);

  // Global Color Table (256 * 3)
  const gct = new Uint8Array(768);
  for (let i = 0; i < 256; i++) {
    const c = palette[i]!;
    gct[i * 3] = c[0];
    gct[i * 3 + 1] = c[1];
    gct[i * 3 + 2] = c[2];
  }
  push(gct);

  // NETSCAPE2.0 infinite loop extension
  push([0x21, 0xff, 0x0b, 0x4e, 0x45, 0x54, 0x53, 0x43, 0x41, 0x50, 0x45, 0x32, 0x2e, 0x30, 0x03, 0x01, 0x00, 0x00, 0x00]);

  let prevIndexed: Uint8Array | null = null;
  for (const frame of frames) {
    const indexed = new Uint8Array(width * height);
    for (let i = 0, p = 0; i < indexed.length; i++, p += 4) {
      indexed[i] = frame.rgba[p + 3]! < 128 ? TRANSPARENT_INDEX : lookup(frame.rgba[p]!, frame.rgba[p + 1]!, frame.rgba[p + 2]!);
    }

    let x0 = 0, y0 = 0, x1 = width - 1, y1 = height - 1;
    let payload: Uint8Array;
    if (prevIndexed) {
      let minX = width, minY = height, maxX = -1, maxY = -1;
      for (let y = 0; y < height; y++) {
        const rowOff = y * width;
        for (let x = 0; x < width; x++) {
          if (indexed[rowOff + x] !== prevIndexed[rowOff + x]) {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
      }
      if (maxX < 0) {
        // Identical frame: emit 1x1 transparent patch to preserve timing cleanly.
        x0 = 0; y0 = 0; x1 = 0; y1 = 0;
        payload = Uint8Array.from([TRANSPARENT_INDEX]);
      } else {
        x0 = minX; y0 = minY; x1 = maxX; y1 = maxY;
        const fw = x1 - x0 + 1;
        const fh = y1 - y0 + 1;
        payload = new Uint8Array(fw * fh);
        for (let y = 0; y < fh; y++) {
          const srcRow = (y0 + y) * width + x0;
          const dstRow = y * fw;
          for (let x = 0; x < fw; x++) {
            const cur = indexed[srcRow + x]!;
            payload[dstRow + x] = cur === prevIndexed[srcRow + x] ? TRANSPARENT_INDEX : cur;
          }
        }
      }
    } else {
      payload = indexed;
    }
    prevIndexed = indexed;

    const fw = x1 - x0 + 1;
    const fh = y1 - y0 + 1;
    // Graphic Control Extension: disposal=1 (keep), transparent=true, index=255
    push([0x21, 0xf9, 0x04, 0x05, ...u16(frame.delayCs), TRANSPARENT_INDEX, 0x00]);
    // Image Descriptor
    push([0x2c, ...u16(x0), ...u16(y0), ...u16(fw), ...u16(fh), 0x00]);
    push(lzwEncode(payload));
  }

  push([0x3b]); // Trailer
  const total = chunks.reduce((sum, c) => sum + c.length, 0);
  const result = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.length; }
  return result;
}

// ── Run the real Grasshopper CLI to capture authentic ANSI output ─────────────
function runRealGhop(args: string[], env: Record<string, string>): string {
  const res = Bun.spawnSync([process.execPath, resolve("src/cli.ts"), ...args], {
    env: { ...process.env, FORCE_COLOR: "1", COLORTERM: "truecolor", TERM: "xterm-256color", ...env },
    stdout: "pipe",
    stderr: "pipe",
  });
  if (res.exitCode !== 0) {
    throw new Error(`ghop ${args.join(" ")} failed (${res.exitCode}): ${new TextDecoder().decode(res.stderr)}`);
  }
  return new TextDecoder().decode(res.stdout).replace(/\r\n/g, "\n");
}

function buildDemoHistory(): string {
  // Varied developer history (<= 6 top commands, no accidental 4x filler cycles).
  const commands: string[] = [];
  const uniqueFillers = [
    "ls -la", "ls src", "ls test", "ls assets", "ls scripts",
    "code src/cli.ts", "code README.md", "code package.json", "code tsconfig.json",
    "git log --oneline -n 5", "git log --oneline -n 10", "git branch -a", "git stash list",
    "npm run typecheck", "npm run lint", "docker ps", "docker logs api",
    "git status -s", "git diff README.md", "git diff package.json", "git show HEAD",
    "npm outdated", "docker images", "ls -lh", "git remote -v", "git tag -l",
    "npm run dev", "docker compose ps", "docker compose logs", "git rev-parse HEAD",
  ];
  let u = 0;
  const sep = () => uniqueFillers[u++ % uniqueFillers.length]!;
  for (let i = 0; i < 22; i++) {
    commands.push("git status", sep());
    if (i < 12) commands.push("docker compose up -d", sep());
    if (i < 9) commands.push("git fetch --prune", sep());
    if (i < 9) commands.push("npm test", sep());
    if (i < 7) commands.push("npm run build", sep());
  }
  commands.push(
    "history | grep deploy", "ls -la",
    "history | grep test", "docker ps",
    "history | grep build", "git branch -a",
    "cat package.json | grep name", "ls src",
    "cat package.json | grep version", "ls test",
    "cat README.md | grep stats", "ls scripts",
    "gti status", "git status",
    "gti status", "git status",
    "gti status", "git status",
    "git push --force origin main", "git branch -a",
    "git push --force origin main",
  );
  return commands.join("\n") + "\n";
}

function main(): void {
  const tempRoot = mkdtempSync(join(tmpdir(), "ghop-demo-"));
  try {
    const ghopHome = join(tempRoot, "data");
    const histFile = join(tempRoot, "bash_history");
    writeFileSync(histFile, buildDemoHistory());
    const env = { GRASSHOPPER_HOME: ghopHome, GHOP_SHELL: "bash", GHOP_HISTFILE: histFile };

    // Capture 100% real Grasshopper outputs with truecolor ANSI styling.
    const statsOut = runRealGhop(["stats", "--shell", "bash", "--histfile", histFile], env)
      // Keep the stats scene focused and unclipped inside the 29-row viewport.
      .replace(/\n\x1b\[2mTop unknown commands[\s\S]*?\x1b\[22m\n/, "\n");
    const analyzeOut = runRealGhop(["analyze", "--local", "--shell", "bash", "--histfile", histFile], env);

    // Find the ID of the generated `gs` alias recommendation dynamically.
    const listJson = JSON.parse(runRealGhop(["list", "--json"], env)) as { id: number; action?: { type: string; name?: string } | null }[];
    const gsRec = listJson.find(r => r.action?.type === "alias" && r.action.name === "gs");
    if (!gsRec) throw new Error("Expected `gs` alias recommendation in demo output");

    const showOut = runRealGhop(["show", String(gsRec.id)], env);
    const acceptOut = runRealGhop(["accept", String(gsRec.id), "--mode", "auto", "--yes"], env);

    // Script the asciinema recording timeline.
    const term = new Terminal(COLS, ROWS);
    const castEvents: CastEvent[] = [];
    const keyframes: { snap: { grid: Cell[][]; row: number; col: number }; delayCs: number; cursor: boolean }[] = [];
    let clock = 0;

    const record = (text: string, delayCs: number, cursor = true) => {
      term.write(text);
      if (text) castEvents.push({ time: Number(clock.toFixed(3)), data: text });
      keyframes.push({ snap: term.snapshot(), delayCs, cursor });
      clock += delayCs / 100;
    };

    const PROMPT = "\x1b[38;2;79;119;45m~/app\x1b[39m \x1b[38;2;124;181;24m$\x1b[39m ";
    const typeCommand = (cmd: string) => {
      record(PROMPT, 35, true);
      // Type smoothly in 2-char chunks for crisp animation & compact file size
      for (let i = 0; i < cmd.length; i += 2) {
        record(cmd.slice(i, i + 2), 8, true);
      }
      record("\n", 18, false);
    };

    // Scene 1: Offline habits dashboard (`ghop stats`)
    typeCommand("ghop stats");
    record(statsOut.trimEnd(), 420, false);

    // Scene 2: Local rule analysis + grounded evidence card (`ghop analyze --local` & `ghop show`)
    term.clear();
    castEvents.push({ time: Number(clock.toFixed(3)), data: "\x1b[2J\x1b[H" });
    typeCommand("ghop analyze --local");
    record(analyzeOut + "\n", 260, false);
    typeCommand(`ghop show ${gsRec.id}`);
    record(showOut + "\n", 420, false);

    // Scene 3: Safe auto-apply + live zero-spawn alias nudge!
    term.clear();
    castEvents.push({ time: Number(clock.toFixed(3)), data: "\x1b[2J\x1b[H" });
    typeCommand(`ghop accept ${gsRec.id} --mode auto --yes`);
    record(acceptOut + "\n", 240, false);

    typeCommand("git status");
    const gitStatusOut = [
      "On branch \x1b[38;2;181;228;140mmain\x1b[39m",
      "nothing to commit, working tree clean",
      "\x1b[38;2;244;162;89mghop: use gs instead of git status\x1b[39m",
      "",
    ].join("\n");
    record(gitStatusOut + "\n", 360, false);

    typeCommand("gs");
    const gsOut = [
      "On branch \x1b[38;2;181;228;140mmain\x1b[39m",
      "nothing to commit, working tree clean",
      "",
    ].join("\n");
    record(gsOut + "\n", 30, true);
    record(PROMPT, 260, true);

    // Compute progress ratio across total timeline duration
    const totalCs = keyframes.reduce((sum, f) => sum + f.delayCs, 0);
    let elapsedCs = 0;
    const renderedFrames: { rgba: Uint8Array; delayCs: number }[] = [];
    for (const kf of keyframes) {
      const progress = totalCs > 0 ? Math.min(1, (elapsedCs + kf.delayCs) / totalCs) : 1;
      elapsedCs += kf.delayCs;
      const svg = renderSvgFrame({ ...kf, progress });
      const resvg = new Resvg(svg, {
        font: {
          fontFiles: FONT.files,
          loadSystemFonts: FONT.files.length === 0,
          defaultFontFamily: FONT.family,
        },
      });
      const rendered = resvg.render();
      renderedFrames.push({ rgba: rendered.pixels, delayCs: kf.delayCs });
    }

    const gif = encodeGif(IMG_W, IMG_H, renderedFrames);
    const outPath = new URL("../assets/demo.gif", import.meta.url);
    writeFileSync(outPath, gif);

    // Optional --cast <path> to also export the authentic asciinema v2 .cast file
    const castArgIdx = process.argv.indexOf("--cast");
    if (castArgIdx >= 0 && process.argv[castArgIdx + 1]) {
      const header = JSON.stringify({ version: 2, width: COLS, height: ROWS, title: "Grasshopper (ghop) Demo" });
      const body = castEvents.map(e => JSON.stringify([e.time, "o", e.data])).join("\n");
      writeFileSync(process.argv[castArgIdx + 1]!, `${header}\n${body}\n`);
    }

    // Optional --preview <dir> to dump PNG stills of key scenes for visual inspection
    const previewIdx = process.argv.indexOf("--preview");
    if (previewIdx >= 0 && process.argv[previewIdx + 1]) {
      const dir = process.argv[previewIdx + 1]!;
      mkdirSync(dir, { recursive: true });
      const pauses = keyframes.map((k, idx) => ({ idx, delay: k.delayCs })).filter(x => x.delay >= 200);
      for (const [n, { idx }] of pauses.entries()) {
        const svg = renderSvgFrame({ ...keyframes[idx]!, progress: (idx + 1) / keyframes.length });
        const png = new Resvg(svg, {
          font: { fontFiles: FONT.files, loadSystemFonts: FONT.files.length === 0, defaultFontFamily: FONT.family },
        }).render().asPng();
        writeFileSync(join(dir, `scene-${n + 1}.png`), png);
      }
    }

    console.log(`Generated assets/demo.gif (${IMG_W}x${IMG_H}, ${renderedFrames.length} frames, ${(gif.length / 1024).toFixed(1)} KB, ${(totalCs / 100).toFixed(1)}s)`);
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
}

main();
