/**
 * Argument parsing and help rendering.
 *
 * Every command declares its options; anything else is rejected with a suggestion, so a typo
 * such as `--dryrun` can never silently turn a preview into a write.
 *
 * - `--eui-*` arguments are positionals (token names), never options.
 * - Arguments that look like negative numbers or dimensions (`-4px`, `-.5`) are positionals.
 * - String options take the next argument even if it starts with a single dash.
 */

import { c, sym } from './ui.mjs';

export const EXIT = Object.freeze({ OK: 0, FAIL: 1, USAGE: 2 });

export class CliError extends Error {
  constructor(message, { hint = '', exitCode = EXIT.USAGE } = {}) {
    super(message);
    this.name = 'CliError';
    this.hint = hint;
    this.exitCode = exitCode;
  }
}

export const usageError = (message, hint = '') => new CliError(message, { hint, exitCode: EXIT.USAGE });

/** Options accepted by every command. */
export const GLOBAL_OPTIONS = {
  cwd: { type: 'string', value: 'path', description: 'Repository root (auto-detected from the working directory)' },
  json: { type: 'boolean', description: 'Machine-readable JSON output' },
  'no-color': { type: 'boolean', description: 'Disable colour (NO_COLOR is honoured too)' },
  color: { type: 'boolean', description: 'Force colour', hidden: true },
  help: { type: 'boolean', short: 'h', description: 'Show help' },
};

export function levenshtein(a, b) {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
  }
  return dp[a.length][b.length];
}

/** Closest candidate within a small edit distance, or null. */
export function suggest(input, candidates) {
  let best = null;
  let bestScore = Infinity;
  for (const candidate of candidates) {
    const score = levenshtein(input, candidate);
    if (score < bestScore) {
      best = candidate;
      bestScore = score;
    }
  }
  return best !== null && bestScore <= Math.max(2, Math.floor(input.length / 3)) ? best : null;
}

function unknownOption(flag, spec, context) {
  const names = Object.entries(spec)
    .filter(([, o]) => !o.hidden)
    .map(([name]) => `--${name}`);
  const guess = flag.startsWith('--') ? suggest(flag, names) : null;
  return usageError(
    `Unknown option ${flag}${context ? ` for \`${context}\`` : ''}.`,
    guess ? `Did you mean ${guess}?` : `Run \`${context || 'eui'} --help\` to see the available options.`,
  );
}

function checkChoice(name, option, value) {
  if (option.choices && !option.choices.includes(value)) {
    const guess = suggest(value, option.choices);
    throw usageError(
      `Invalid value "${value}" for --${name}.`,
      `Expected one of: ${option.choices.join(', ')}.${guess ? ` Did you mean "${guess}"?` : ''}`,
    );
  }
}

/**
 * Parses argv against an option spec ({ name: { type: 'boolean' | 'string', short?, choices?, multiple? } }).
 * Returns { positionals, flags }.
 */
export function parseArgs(argv, options = {}, context = '') {
  const spec = { ...GLOBAL_OPTIONS, ...options };
  const shorts = {};
  for (const [name, option] of Object.entries(spec)) if (option.short) shorts[option.short] = name;

  const positionals = [];
  const flags = {};
  const assign = (name, value) => {
    if (spec[name].multiple) (flags[name] ??= []).push(value);
    else flags[name] = value;
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--') {
      positionals.push(...argv.slice(i + 1));
      break;
    }
    if (!arg.startsWith('-') || arg === '-' || arg.startsWith('--eui-') || /^-[\d.]/.test(arg)) {
      positionals.push(arg);
      continue;
    }

    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      const name = eq === -1 ? arg.slice(2) : arg.slice(2, eq);
      const option = spec[name];
      if (!option) throw unknownOption(`--${name}`, spec, context);
      if (option.type === 'boolean') {
        if (eq !== -1) throw usageError(`Option --${name} does not take a value.`);
        flags[name] = true;
        continue;
      }
      let value;
      if (eq !== -1) {
        value = arg.slice(eq + 1);
      } else {
        const next = argv[i + 1];
        if (next === undefined || (next.startsWith('--') && !next.startsWith('--eui-'))) {
          throw usageError(`Option --${name} requires a value.`, `Usage: --${name} <${option.value ?? 'value'}>`);
        }
        value = next;
        i++;
      }
      checkChoice(name, option, value);
      assign(name, value);
      continue;
    }

    const letters = arg.slice(1);
    for (let j = 0; j < letters.length; j++) {
      const name = shorts[letters[j]];
      if (!name) throw unknownOption(`-${letters[j]}`, spec, context);
      const option = spec[name];
      if (option.type === 'boolean') {
        flags[name] = true;
        continue;
      }
      let value = letters.slice(j + 1);
      if (!value) {
        value = argv[i + 1];
        if (value === undefined) throw usageError(`Option -${letters[j]} requires a value.`);
        i++;
      }
      checkChoice(name, option, value);
      assign(name, value);
      break;
    }
  }

  return { positionals, flags };
}

/** Rejects options that the parsed command accepts in general but the chosen subcommand does not. */
export function assertOptionsAllowed(flags, allowed, context) {
  const permitted = new Set([...Object.keys(GLOBAL_OPTIONS), ...allowed]);
  for (const name of Object.keys(flags)) {
    if (!permitted.has(name)) {
      throw usageError(
        `Option --${name} is not valid for \`${context}\`.`,
        `Run \`${context} --help\` to see its options.`,
      );
    }
  }
}

/** Formats `-o, --out <file>` for help output. */
function optionLabel(name, option) {
  const short = option.short ? `-${option.short}, ` : '    ';
  const value = option.type === 'string' ? ` <${option.value ?? 'value'}>` : '';
  return `${short}--${name}${value}`;
}

function twoColumn(rows, indent = 2) {
  const width = Math.min(34, Math.max(...rows.map(([left]) => left.length)));
  return rows
    .map(([left, right]) => {
      const pad = left.length > width ? `\n${' '.repeat(indent + width + 2)}` : ' '.repeat(width - left.length + 2);
      return `${' '.repeat(indent)}${c.cyan(left)}${pad}${right}`;
    })
    .join('\n');
}

/**
 * Renders consistent help text:
 *   { title, summary, usage: [], sections: [{ title, rows: [[left, right]] }], options: spec, examples: [] }
 */
export function renderHelp({ title, summary, usage = [], sections = [], options, examples = [], notes = [] }) {
  const lines = ['', `${c.bold(title)}${summary ? `  ${c.dim(sym.dot)}  ${summary}` : ''}`, ''];
  if (usage.length) {
    lines.push(c.bold('Usage'), ...usage.map((u) => `  ${u}`), '');
  }
  for (const section of sections) {
    lines.push(c.bold(section.title), twoColumn(section.rows), '');
  }
  if (options) {
    const rows = Object.entries(options)
      .filter(([, o]) => !o.hidden)
      .map(([name, o]) => {
        const extras = [];
        if (o.choices) extras.push(o.choices.join(' | '));
        if (o.default !== undefined) extras.push(`default: ${o.default}`);
        return [optionLabel(name, o), `${o.description}${extras.length ? c.dim(`  [${extras.join('; ')}]`) : ''}`];
      });
    if (rows.length) lines.push(c.bold('Options'), twoColumn(rows), '');
  }
  const globals = Object.entries(GLOBAL_OPTIONS)
    .filter(([, o]) => !o.hidden)
    .map(([name, o]) => [optionLabel(name, o), o.description]);
  lines.push(c.bold('Global options'), twoColumn(globals), '');
  if (examples.length) {
    lines.push(c.bold('Examples'), ...examples.map((e) => `  ${c.dim('$')} ${e}`), '');
  }
  for (const note of notes) lines.push(c.dim(note));
  if (notes.length) lines.push('');
  return lines.join('\n');
}
