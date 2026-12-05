/**
 * Terminal output: colour and symbol detection, tables, diffs, headings and status lines.
 *
 * Reports go to stdout; errors and hints go to stderr. Colour is decided per stream, so
 * `eui tokens export > tokens.json` stays free of escape codes while errors stay coloured.
 */

import process from 'node:process';

const ESC = '\u001b';
const ANSI_PATTERN = new RegExp(`${ESC}\\[[0-9;]*m`, 'g');

let colorOverride = null;

/** Forces colour on (true) or off (false); null restores automatic detection. */
export function setColorMode(mode) {
  colorOverride = mode;
}

function streamSupportsColor(stream) {
  if (colorOverride !== null) return colorOverride;
  const { env } = process;
  if ('NO_COLOR' in env && env.NO_COLOR !== '') return false;
  if ('FORCE_COLOR' in env) return env.FORCE_COLOR !== '0' && env.FORCE_COLOR !== 'false';
  if (env.TERM === 'dumb') return false;
  return Boolean(stream && stream.isTTY);
}

const trueColor = () => ['truecolor', '24bit'].includes(process.env.COLORTERM ?? '');

/** Whether the terminal can be expected to render the Unicode symbols below. */
export const unicode = (() => {
  const { env } = process;
  if (env.EUI_ASCII === '1') return false;
  if (process.platform !== 'win32') return env.TERM !== 'linux';
  return Boolean(
    env.WT_SESSION ||
      env.TERM_PROGRAM === 'vscode' ||
      env.ConEmuTask === '{cmd::Cmder}' ||
      env.TERMINAL_EMULATOR === 'JetBrains-JediTerm' ||
      env.TERM === 'xterm-256color' ||
      env.TERM === 'alacritty',
  );
})();

export const sym = unicode
  ? { ok: '✔', fail: '✖', warn: '⚠', info: 'ℹ', arrow: '›', dot: '·', rule: '─', bar: '│', ellipsis: '…', swatch: '■', tee: '├─', end: '└─' }
  : { ok: '√', fail: 'x', warn: '!', info: 'i', arrow: '>', dot: '-', rule: '-', bar: '|', ellipsis: '...', swatch: '#', tee: '|-', end: '`-' };

function makeStyler(stream) {
  const wrap = (open, close) => (text) =>
    streamSupportsColor(stream) ? `${ESC}[${open}m${text}${ESC}[${close}m` : String(text);
  return {
    bold: wrap(1, 22),
    dim: wrap(2, 22),
    italic: wrap(3, 23),
    red: wrap(31, 39),
    green: wrap(32, 39),
    yellow: wrap(33, 39),
    blue: wrap(34, 39),
    magenta: wrap(35, 39),
    cyan: wrap(36, 39),
    gray: wrap(90, 39),
    /** A coloured square for a resolved colour, when the terminal supports 24-bit colour. */
    swatch: (rgb) =>
      streamSupportsColor(stream) && trueColor() && rgb
        ? `${ESC}[38;2;${Math.round(rgb.r)};${Math.round(rgb.g)};${Math.round(rgb.b)}m${sym.swatch}${ESC}[39m`
        : '',
    /** Swatch followed by a space, or nothing when swatches are unavailable. */
    swatchPrefix(rgb) {
      const s = this.swatch(rgb);
      return s ? `${s} ` : '';
    },
    get enabled() {
      return streamSupportsColor(stream);
    },
  };
}

/** Styler for stdout. */
export const c = makeStyler(process.stdout);
/** Styler for stderr. */
export const ce = makeStyler(process.stderr);

export const stripAnsi = (text) => String(text).replace(ANSI_PATTERN, '');
export const visibleLength = (text) => [...stripAnsi(text)].length;

export const out = (line = '') => process.stdout.write(`${line}\n`);
export const errOut = (line = '') => process.stderr.write(`${line}\n`);

/** `title  ·  meta  ·  meta` followed by a blank line. */
export function heading(title, meta = []) {
  const parts = meta.filter(Boolean);
  out();
  out(`${c.bold(title)}${parts.length ? c.dim(`  ${sym.dot}  ${parts.join(`  ${sym.dot}  `)}`) : ''}`);
  out();
}

export const status = {
  ok: (message) => out(`${c.green(sym.ok)} ${message}`),
  warn: (message) => out(`${c.yellow(sym.warn)} ${message}`),
  fail: (message) => out(`${c.red(sym.fail)} ${message}`),
  info: (message) => out(`${c.blue(sym.info)} ${message}`),
  note: (message) => out(`${c.dim(sym.arrow)} ${message}`),
};

/** Error to stderr, with optional multi-line hint. */
export function printError(message, hint = '') {
  errOut(`${ce.red(`${sym.fail} ${message}`)}`);
  for (const line of String(hint || '').split('\n').filter(Boolean)) {
    errOut(`  ${ce.dim(sym.arrow)} ${line}`);
  }
}

/** Warning to stderr (used where stdout carries data, such as exports). */
export function printWarning(message) {
  errOut(`${ce.yellow(sym.warn)} ${message}`);
}

export const plural = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

export function formatDuration(ms) {
  return ms < 1000 ? `${Math.round(ms)}ms` : `${(ms / 1000).toFixed(2)}s`;
}

function truncate(text, width) {
  if (visibleLength(text) <= width) return text;
  const plain = [...stripAnsi(text)];
  if (width <= 1) return plain.slice(0, width).join('');
  return `${plain.slice(0, width - 1).join('')}${unicode ? '…' : '~'}`;
}

/**
 * Renders an aligned table.
 * columns: [{ header, align?: 'left' | 'right', shrink?: boolean, min?: number, width?: number }]
 * `width` sets a minimum width, so several tables can share one alignment.
 * Shrinkable columns are truncated with an ellipsis to fit the terminal width (TTY only).
 */
export function table(columns, rows, { indent = 2, header = true, gap = 2 } = {}) {
  const widths = columns.map((col, i) =>
    Math.max(col.width ?? 0, header ? visibleLength(col.header ?? '') : 0, ...rows.map((row) => visibleLength(row[i] ?? ''))),
  );

  const available = process.stdout.isTTY && process.stdout.columns ? process.stdout.columns : Infinity;
  const total = () => indent + widths.reduce((a, b) => a + b, 0) + gap * (columns.length - 1);
  let overflow = total() - available;
  if (overflow > 0) {
    const shrinkable = columns
      .map((col, i) => ({ col, i }))
      .filter(({ col }) => col.shrink)
      .sort((a, b) => widths[b.i] - widths[a.i]);
    for (const { col, i } of shrinkable) {
      if (overflow <= 0) break;
      const min = col.min ?? 12;
      const reducible = Math.max(0, widths[i] - min);
      const cut = Math.min(reducible, overflow);
      widths[i] -= cut;
      overflow -= cut;
    }
  }

  const pad = (text, i) => {
    const cell = truncate(String(text ?? ''), widths[i]);
    const space = ' '.repeat(Math.max(0, widths[i] - visibleLength(cell)));
    return columns[i].align === 'right' ? `${space}${cell}` : `${cell}${space}`;
  };
  const prefix = ' '.repeat(indent);
  const join = (cells) => `${prefix}${cells.join(' '.repeat(gap))}`.trimEnd();

  const lines = [];
  if (header) {
    lines.push(join(columns.map((col, i) => c.bold(pad(col.header ?? '', i)))));
    lines.push(join(widths.map((w) => c.dim(sym.rule.repeat(w)))));
  }
  for (const row of rows) lines.push(join(row.map((cell, i) => pad(cell, i))));
  return lines.join('\n');
}

/** Two-column key/value list, keys dimmed and aligned. */
export function keyValues(pairs, { indent = 2 } = {}) {
  const width = Math.max(...pairs.map(([k]) => visibleLength(k)));
  return pairs
    .map(([k, v]) => `${' '.repeat(indent)}${c.dim(k.padEnd(width))}  ${v}`)
    .join('\n');
}

/**
 * Line diff of a localised change (one hunk, with context), rendered with line numbers:
 *
 *   src/themes/light.css
 *      7 │ -  --eui-color-primary: #0a6ed1;
 *      7 │ +  --eui-color-primary: #0057b8;
 */
export function renderDiff(label, before, after, { context = 1, indent = 2 } = {}) {
  const a = before.split('\n');
  const b = after.split('\n');
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length - 1;
  let endB = b.length - 1;
  while (endA >= start && endB >= start && a[endA] === b[endB]) {
    endA--;
    endB--;
  }
  const prefix = ' '.repeat(indent);
  const lines = [`${prefix}${c.bold(label)}`];
  if (start > endA && start > endB) {
    lines.push(`${prefix}${c.dim('(no changes)')}`);
    return lines.join('\n');
  }
  const numberWidth = String(Math.max(endA, endB) + context + 2).length;
  const gutter = (n) => c.dim(`${String(n).padStart(numberWidth)} ${sym.bar}`);
  for (let i = Math.max(0, start - context); i < start; i++) lines.push(`${prefix}${gutter(i + 1)}   ${c.dim(a[i])}`);
  for (let i = start; i <= endA; i++) lines.push(`${prefix}${gutter(i + 1)} ${c.red(`- ${a[i]}`)}`);
  for (let i = start; i <= endB; i++) lines.push(`${prefix}${gutter(i + 1)} ${c.green(`+ ${b[i]}`)}`);
  for (let i = endB + 1; i <= Math.min(b.length - 1, endB + context); i++) {
    lines.push(`${prefix}${gutter(i + 1)}   ${c.dim(b[i])}`);
  }
  return lines.join('\n');
}

/** Footer summary line: `✖ 4 errors · 12 warnings · 0.41s`. */
export function summaryLine(kind, parts) {
  const icon = kind === 'ok' ? c.green(sym.ok) : kind === 'warn' ? c.yellow(sym.warn) : c.red(sym.fail);
  return `${icon} ${parts.filter(Boolean).join(c.dim(`  ${sym.dot}  `))}`;
}
