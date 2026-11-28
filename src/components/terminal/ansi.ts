/**
 * A small ANSI/VT output parser for the Terminal. It turns program output into
 * styled lines: SGR colors and attributes (16, 256 and 24-bit colors), carriage
 * returns and backspaces that overwrite (progress bars, spinners), and the erase
 * and cursor-column sequences such output uses. Everything else (OSC titles,
 * cursor movement between lines, modes) is dropped, so it never shows up as text.
 * It is not a screen emulator: interactive full-screen programs are out of scope.
 */

/** A color: an index into the 256-color palette, or a CSS color for 24-bit output. */
export type AnsiColor = number | string;

export interface AnsiStyle {
  fg?: AnsiColor;
  bg?: AnsiColor;
  bold?: boolean;
  dim?: boolean;
  italic?: boolean;
  underline?: boolean;
  inverse?: boolean;
  strike?: boolean;
}

export interface AnsiSegment {
  text: string;
  style: AnsiStyle;
}

/** One output line as styled segments. */
export type AnsiLine = AnsiSegment[];

const EMPTY: AnsiStyle = Object.freeze({});

// CSI, OSC (BEL or ST terminated), and two-character escapes.
// eslint-disable-next-line no-control-regex
const TOKEN = /\x1b\[([0-?]*)[ -/]*([@-~])|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[()*+#%][ -~]?|\x1b[^[\]]|[\x00-\x08\x0b-\x1f\x7f]/g;
// A sequence cut off at the end of a streamed chunk: hidden until the rest arrives.
// eslint-disable-next-line no-control-regex
const PARTIAL_TAIL = /\x1b(?:\[[0-?]*[ -/]*|\][^\x07\x1b]*)?$/;
// eslint-disable-next-line no-control-regex
const STRIP = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[()*+#%][ -~]?|\x1b[^[\]]?/g;

/** Removes escape sequences, leaving the text as a plain log would show it. */
export function stripAnsi(input: string): string {
  return input.indexOf('\x1b') === -1 ? input : input.replace(STRIP, '');
}

function sameStyle(a: AnsiStyle, b: AnsiStyle): boolean {
  return a === b || (a.fg === b.fg && a.bg === b.bg && !a.bold === !b.bold && !a.dim === !b.dim && !a.italic === !b.italic
    && !a.underline === !b.underline && !a.inverse === !b.inverse && !a.strike === !b.strike);
}

function extendedColor(params: number[], i: number): { color?: AnsiColor; next: number } {
  const mode = params[i + 1];
  if (mode === 5 && params.length > i + 2) {
    const n = params[i + 2];
    return { color: n >= 0 && n <= 255 ? n : undefined, next: i + 2 };
  }
  if (mode === 2 && params.length > i + 4) {
    const [r, g, b] = [params[i + 2], params[i + 3], params[i + 4]].map((v) => Math.max(0, Math.min(255, v || 0)));
    return { color: `rgb(${r}, ${g}, ${b})`, next: i + 4 };
  }
  return { next: params.length };
}

/** Applies an SGR parameter list to a style and returns the new style. */
export function applySgr(style: AnsiStyle, raw: string): AnsiStyle {
  const params = raw === '' ? [0] : raw.split(/[;:]/).map((p) => (p === '' ? 0 : Number(p)));
  let s: AnsiStyle = { ...style };
  for (let i = 0; i < params.length; i++) {
    const p = params[i];
    if (p === 0) s = {};
    else if (p === 1) s.bold = true;
    else if (p === 2) s.dim = true;
    else if (p === 3) s.italic = true;
    else if (p === 4) s.underline = true;
    else if (p === 7) s.inverse = true;
    else if (p === 9) s.strike = true;
    else if (p === 22) { s.bold = false; s.dim = false; }
    else if (p === 23) s.italic = false;
    else if (p === 24) s.underline = false;
    else if (p === 27) s.inverse = false;
    else if (p === 29) s.strike = false;
    else if (p >= 30 && p <= 37) s.fg = p - 30;
    else if (p >= 90 && p <= 97) s.fg = p - 90 + 8;
    else if (p === 39) s.fg = undefined;
    else if (p >= 40 && p <= 47) s.bg = p - 40;
    else if (p >= 100 && p <= 107) s.bg = p - 100 + 8;
    else if (p === 49) s.bg = undefined;
    else if (p === 38 || p === 48) {
      const { color, next } = extendedColor(params, i);
      if (color !== undefined) s[p === 38 ? 'fg' : 'bg'] = color;
      i = next;
    }
  }
  for (const key of Object.keys(s) as (keyof AnsiStyle)[]) if (s[key] === undefined || s[key] === false) delete s[key];
  return Object.keys(s).length ? s : EMPTY;
}

/** A line being built: segments plus the cursor column. */
class LineBuffer {
  segments: AnsiSegment[] = [];
  length = 0;
  cursor = 0;

  write(text: string, style: AnsiStyle) {
    if (!text) return;
    if (this.cursor === this.length) {
      const last = this.segments[this.segments.length - 1];
      if (last && sameStyle(last.style, style)) last.text += text;
      else this.segments.push({ text, style });
      const n = [...text].length;
      this.length += n;
      this.cursor += n;
      return;
    }
    // Overwrite from the cursor (after \r, \b or a column move): rare, so work on cells.
    const cells = this.cells();
    while (cells.length < this.cursor) cells.push({ ch: ' ', style: EMPTY });
    for (const ch of text) cells[this.cursor++] = { ch, style };
    this.setCells(cells);
  }

  /** CSI K: 0 erases to the end of the line, 1 to the cursor, 2 the whole line. */
  erase(mode: number) {
    const cells = this.cells();
    if (mode === 2) this.setCells([]);
    else if (mode === 1) this.setCells(cells.map((c, i) => (i < this.cursor ? { ch: ' ', style: EMPTY } : c)));
    else this.setCells(cells.slice(0, this.cursor));
  }

  private cells(): { ch: string; style: AnsiStyle }[] {
    const out: { ch: string; style: AnsiStyle }[] = [];
    for (const seg of this.segments) for (const ch of seg.text) out.push({ ch, style: seg.style });
    return out;
  }

  private setCells(cells: { ch: string; style: AnsiStyle }[]) {
    const segments: AnsiSegment[] = [];
    for (const { ch, style } of cells) {
      const last = segments[segments.length - 1];
      if (last && sameStyle(last.style, style)) last.text += ch;
      else segments.push({ text: ch, style });
    }
    this.segments = segments;
    this.length = cells.length;
  }
}

/**
 * Parses program output into styled lines. A trailing newline does not produce
 * an empty last line, and an escape sequence cut off at the very end is hidden.
 */
export function parseAnsi(input: string): AnsiLine[] {
  const text = input.replace(/\r\n/g, '\n').replace(PARTIAL_TAIL, '');
  const lines: AnsiLine[] = [];
  let line = new LineBuffer();
  let style: AnsiStyle = EMPTY;
  let last = 0;
  const flushText = (end: number) => {
    if (end <= last) return;
    const chunk = text.slice(last, end);
    const parts = chunk.split('\n');
    parts.forEach((part, i) => {
      if (i > 0) { lines.push(line.segments); line = new LineBuffer(); }
      line.write(part, style);
    });
  };
  TOKEN.lastIndex = 0;
  for (let m = TOKEN.exec(text); m; m = TOKEN.exec(text)) {
    flushText(m.index);
    last = TOKEN.lastIndex;
    const token = m[0];
    if (token === '\r') line.cursor = 0;
    else if (token === '\b') line.cursor = Math.max(0, line.cursor - 1);
    else if (m[2] !== undefined) {
      const params = m[1];
      const n = params === '' ? NaN : Number(params);
      switch (m[2]) {
        case 'm': if (/^[\d;:]*$/.test(params)) style = applySgr(style, params); break;
        case 'K': line.erase(Number.isNaN(n) ? 0 : n); break;
        case 'G': line.cursor = Math.max(0, (Number.isNaN(n) ? 1 : n) - 1); break;
        case 'C': line.cursor += Number.isNaN(n) || n < 1 ? 1 : n; break;
        case 'D': line.cursor = Math.max(0, line.cursor - (Number.isNaN(n) || n < 1 ? 1 : n)); break;
        default: break;
      }
    }
  }
  flushText(text.length);
  if (line.length > 0 || line.segments.length > 0) lines.push(line.segments);
  return lines;
}

/** The xterm 256-color palette entry for indexes 16–255 as a CSS color. */
export function xtermColor(index: number): string {
  if (index >= 232) {
    const v = 8 + (index - 232) * 10;
    return `rgb(${v}, ${v}, ${v})`;
  }
  const i = index - 16;
  const level = (n: number) => (n === 0 ? 0 : 55 + n * 40);
  return `rgb(${level(Math.floor(i / 36))}, ${level(Math.floor(i / 6) % 6)}, ${level(i % 6)})`;
}
