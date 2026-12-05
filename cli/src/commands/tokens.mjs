/**
 * `eui tokens` (aliases: token, t)
 * List, inspect, change, add, export and contrast-check --eui-* design tokens in
 * src/tokens/tokens.css (foundation) and src/themes/*.css.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { assertOptionsAllowed, EXIT, parseArgs, renderHelp, suggest, usageError } from '../utils/args.mjs';
import { resolveColor, toHex } from '../utils/color.mjs';
import { diffContrast, evaluateThemes, loadContrastPairs } from '../utils/contrast.mjs';
import { indentationAt, parseCss, validateCssValue } from '../utils/css.mjs';
import { toDtcg } from '../utils/dtcg.mjs';
import { displayPath, writeFileAtomic } from '../utils/files.mjs';
import {
  discoverThemes,
  findRepoRoot,
  foundationPath,
  layeredTokens,
  readTokens,
  resolveTargets,
  themePath,
  themeScheme,
} from '../utils/repo.mjs';
import {
  c,
  heading,
  out,
  plural,
  printWarning,
  renderDiff,
  status,
  summaryLine,
  sym,
  table,
} from '../utils/ui.mjs';

const SCOPES = ['root', 'compact', 'reduced-motion', 'conditional'];

export const OPTIONS = {
  theme: { type: 'string', short: 't', value: 'name', description: 'Theme name, foundation, or all' },
  scope: { type: 'string', value: 'scope', choices: SCOPES, description: 'Declaration scope' },
  group: { type: 'string', short: 'g', value: 'prefix', description: 'Only tokens starting with --eui-<prefix>' },
  search: { type: 'string', short: 's', value: 'text', description: 'Only tokens whose name or value contains text' },
  section: { type: 'string', value: 'comment', description: 'Insert under the comment section containing this text' },
  format: { type: 'string', short: 'f', value: 'format', choices: ['json', 'dtcg', 'css', 'scss', 'ts'], description: 'Export format', default: 'json' },
  out: { type: 'string', short: 'o', value: 'file', description: 'Write to a file instead of stdout' },
  resolve: { type: 'boolean', description: 'Resolve var() references to final values (json, css, scss, ts)' },
  'dry-run': { type: 'boolean', short: 'n', description: 'Show the change without writing files' },
  force: { type: 'boolean', description: 'Write even if the change introduces contrast regressions' },
  'no-contrast-check': { type: 'boolean', description: 'Skip the WCAG contrast check' },
  verbose: { type: 'boolean', short: 'V', description: 'List every pair, not only problems' },
};

export const SUBCOMMANDS = {
  list: {
    aliases: ['ls'],
    summary: 'List tokens in the foundation file or a theme',
    usage: 'eui tokens list [--theme <name|all>] [--group <prefix>] [--search <text>] [--scope <scope>]',
    options: ['theme', 'scope', 'group', 'search'],
  },
  get: {
    summary: 'Show a token in every file that declares it',
    usage: 'eui tokens get <token> [--theme <name|all>]',
    options: ['theme'],
  },
  set: {
    summary: 'Change a token value, guarded by the contrast check',
    usage: 'eui tokens set <token> <value> [--theme <name|all>] [--scope <scope>] [--dry-run] [--force]',
    options: ['theme', 'scope', 'dry-run', 'force', 'no-contrast-check'],
  },
  add: {
    summary: 'Declare a new token',
    usage: 'eui tokens add <token> <value> [--theme <name|all>] [--section <comment>] [--dry-run]',
    options: ['theme', 'section', 'dry-run'],
  },
  contrast: {
    summary: 'Audit WCAG contrast pairs for themes',
    usage: 'eui tokens contrast [--theme <name|all>] [--verbose]',
    options: ['theme', 'verbose'],
  },
  export: {
    summary: 'Export merged tokens as JSON, DTCG, CSS, SCSS or TypeScript',
    usage: 'eui tokens export [--format <format>] [--theme <name|foundation>] [--resolve] [--out <file>]',
    options: ['theme', 'format', 'out', 'resolve'],
  },
};

const EXAMPLES = {
  list: ['eui tokens list --group space', 'eui tokens list --theme dark --search primary'],
  get: ['eui tokens get --eui-color-primary', 'eui tokens get color-primary --theme dark'],
  set: [
    'eui tokens set --eui-color-primary "#0057b8" --theme light --dry-run',
    'eui tokens set --eui-space-1 -4px',
    'eui tokens set --eui-control-height 1.5rem --scope compact',
  ],
  add: ['eui tokens add --eui-radius-xl 12px --section Radii', 'eui tokens add --eui-color-brand-accent "#5d36ff" --theme all'],
  contrast: ['eui tokens contrast', 'eui tokens contrast --theme dark --verbose'],
  export: [
    'eui tokens export --format dtcg --theme light --out tokens/light.tokens.json',
    'eui tokens export --format ts --theme dark --resolve > tokens.ts',
  ],
};

function help(sub) {
  if (sub && SUBCOMMANDS[sub]) {
    const spec = SUBCOMMANDS[sub];
    return renderHelp({
      title: `eui tokens ${sub}`,
      summary: spec.summary,
      usage: [spec.usage],
      options: Object.fromEntries(spec.options.map((o) => [o, OPTIONS[o]])),
      examples: EXAMPLES[sub],
      notes:
        sub === 'set' || sub === 'add' || sub === 'get'
          ? ['Token names may be written as --eui-color-primary or color-primary.']
          : [],
    });
  }
  return renderHelp({
    title: 'eui tokens',
    summary: 'Manage --eui-* design tokens and themes',
    usage: ['eui tokens <subcommand> [options]'],
    sections: [
      { title: 'Subcommands', rows: Object.entries(SUBCOMMANDS).map(([name, s]) => [name, s.summary]) },
      {
        title: 'Targets (--theme)',
        rows: [
          ['foundation', 'src/tokens/tokens.css (default for list, set, add)'],
          ['<theme>', 'src/themes/<theme>.css'],
          ['all', 'Every theme (and the foundation file for list and get)'],
        ],
      },
    ],
    examples: ['eui tokens list --group space', 'eui tokens set --eui-color-primary "#0057b8" --theme light --dry-run', 'eui tokens contrast'],
    notes: ['Run `eui tokens <subcommand> --help` for its options.'],
  });
}

export async function runTokens(argv) {
  const guessSub = argv.find((a) => !a.startsWith('-'));
  const context = guessSub && (SUBCOMMANDS[guessSub] || guessSub === 'ls') ? `eui tokens ${guessSub === 'ls' ? 'list' : guessSub}` : 'eui tokens';
  const { positionals, flags } = parseArgs(argv, OPTIONS, context);
  const [rawSub, ...rest] = positionals;
  const sub = Object.entries(SUBCOMMANDS).find(([name, s]) => name === rawSub || s.aliases?.includes(rawSub))?.[0];

  if (!rawSub || (flags.help && !sub)) {
    out(help());
    return EXIT.OK;
  }
  if (!sub) {
    const guess = suggest(rawSub, Object.keys(SUBCOMMANDS));
    throw usageError(
      `Unknown tokens subcommand "${rawSub}".`,
      guess ? `Did you mean \`eui tokens ${guess}\`?` : `Choose one of: ${Object.keys(SUBCOMMANDS).join(', ')}.`,
    );
  }
  if (flags.help) {
    out(help(sub));
    return EXIT.OK;
  }
  assertOptionsAllowed(flags, SUBCOMMANDS[sub].options, `eui tokens ${sub}`);

  const root = findRepoRoot(flags.cwd);
  switch (sub) {
    case 'list':
      return tokensList(root, rest, flags);
    case 'get':
      return tokensGet(root, rest, flags);
    case 'set':
      return tokensSet(root, rest, flags);
    case 'add':
      return tokensAdd(root, rest, flags);
    case 'contrast':
      return tokensContrast(root, rest, flags);
    default:
      return tokensExport(root, rest, flags);
  }
}

/* ------------------------------------------------------------------------------------------ */

function normalizeTokenName(raw, command) {
  if (!raw) throw usageError('Missing token name.', `Example: eui tokens ${command} --eui-color-primary`);
  const trimmed = raw.trim();
  const name = trimmed.startsWith('--') ? trimmed : `--eui-${trimmed}`;
  if (!/^--eui-[a-z0-9]+(-[a-z0-9]+)*$/.test(name)) {
    throw usageError(`Invalid token name "${raw}".`, 'Token names are lowercase kebab-case with the --eui- prefix, e.g. --eui-color-primary.');
  }
  return name;
}

function rejectExtraArgs(args, max, usage) {
  if (args.length > max) throw usageError(`Unexpected argument "${args[max]}".`, `Usage: ${usage}`);
}

function allTokenNames(root) {
  const names = new Set(readTokens(foundationPath(root)).map((d) => d.name));
  for (const t of discoverThemes(root)) for (const d of readTokens(themePath(root, t))) names.add(d.name);
  return names;
}

/** Where a token is declared: [{ label, path }]. */
function whereDeclared(root, name) {
  const targets = resolveTargets(root, 'all', { allowAll: true, includeFoundationInAll: true });
  return targets.filter((t) => readTokens(t.path).some((d) => d.name === name));
}

function notFoundHint(root, name) {
  const declared = whereDeclared(root, name);
  if (declared.length) return `It is declared in: ${declared.map((d) => d.label).join(', ')}.`;
  const guess = suggest(name, [...allTokenNames(root)]);
  return guess ? `Did you mean ${guess}?` : 'Run `eui tokens list --theme all --search <text>` to search.';
}

/** A resolved colour swatch (and hex) for display, when the value is a colour. */
function colorPreview(root, theme, value, tokens) {
  const map = tokens ?? layeredTokens(root, theme);
  const scheme = theme ? themeScheme(readFileSync(themePath(root, theme), 'utf8')) : 'light';
  const r = resolveColor(value, { lookup: (n) => map.get(n), scheme });
  return r.ok ? r : null;
}

/* ------------------------------------------------------------------------------------------ */
/* list                                                                                         */
/* ------------------------------------------------------------------------------------------ */

function tokensList(root, args, flags) {
  rejectExtraArgs(args, 0, SUBCOMMANDS.list.usage);
  const targets = resolveTargets(root, flags.theme, { allowAll: true, includeFoundationInAll: true });
  let rows = [];
  for (const target of targets) {
    for (const d of readTokens(target.path)) rows.push({ ...d, source: target.label, theme: target.theme, file: displayPath(root, target.path) });
  }
  if (flags.group) {
    const prefix = `--eui-${flags.group.replace(/^(--eui-|--)/, '')}`;
    rows = rows.filter((t) => t.name === prefix || t.name.startsWith(`${prefix}-`));
  }
  if (flags.search) {
    const q = flags.search.toLowerCase();
    rows = rows.filter((t) => t.name.toLowerCase().includes(q) || t.value.toLowerCase().includes(q));
  }
  if (flags.scope) rows = rows.filter((t) => t.scope === flags.scope);

  if (flags.json) {
    out(
      JSON.stringify(
        {
          targets: targets.map((t) => ({ source: t.label, file: displayPath(root, t.path) })),
          count: rows.length,
          tokens: rows.map(({ name, value, scope, source, file, line }) => ({ name, value, scope, source, file, line })),
        },
        null,
        2,
      ),
    );
    return EXIT.OK;
  }

  const where = targets.length === 1 ? displayPath(root, targets[0].path) : `${targets.length} files`;
  heading('Design tokens', [targets.length === 1 ? targets[0].label : 'all sources', where, plural(rows.length, 'token')]);
  if (rows.length === 0) {
    status.warn('No tokens match.');
    return EXIT.OK;
  }

  const showSource = targets.length > 1;
  const showScope = rows.some((r) => r.scope !== 'root');
  const layered = new Map();
  const preview = (r) => {
    if (!r.name.includes('color')) return '';
    if (!layered.has(r.theme)) layered.set(r.theme, layeredTokens(root, r.theme));
    const res = colorPreview(root, r.theme, r.value, layered.get(r.theme));
    return res ? c.swatchPrefix(res.color) : '';
  };
  const columns = [
    { header: 'Token' },
    { header: 'Value', shrink: true, min: 16 },
    ...(showScope ? [{ header: 'Scope' }] : []),
    ...(showSource ? [{ header: 'Source' }] : []),
    { header: 'Line', align: 'right' },
  ];
  out(
    table(
      columns,
      rows.map((r) => [
        c.cyan(r.name),
        `${preview(r)}${r.value}`,
        ...(showScope ? [r.scope === 'root' ? c.dim('root') : c.magenta(r.scope)] : []),
        ...(showSource ? [c.dim(r.source)] : []),
        c.dim(String(r.line)),
      ]),
    ),
  );
  out();
  return EXIT.OK;
}

/* ------------------------------------------------------------------------------------------ */
/* get                                                                                          */
/* ------------------------------------------------------------------------------------------ */

function tokensGet(root, args, flags) {
  rejectExtraArgs(args, 1, SUBCOMMANDS.get.usage);
  const name = normalizeTokenName(args[0], 'get');
  const targets = resolveTargets(root, flags.theme ?? 'all', { allowAll: true, includeFoundationInAll: true });

  const matches = [];
  for (const target of targets) {
    for (const d of readTokens(target.path).filter((t) => t.name === name)) {
      const res = name.includes('color') || /^#|rgb|hsl|light-dark|color-mix|var\(/.test(d.value)
        ? colorPreview(root, target.theme, d.value)
        : null;
      matches.push({
        source: target.label,
        file: displayPath(root, target.path),
        line: d.line,
        scope: d.scope,
        value: d.value,
        resolved: res ? res.color : null,
      });
    }
  }

  if (flags.json) {
    out(
      JSON.stringify(
        { token: name, matches: matches.map(({ resolved, ...m }) => ({ ...m, resolved: resolved ? toHex(resolved) : null })) },
        null,
        2,
      ),
    );
    return matches.length ? EXIT.OK : EXIT.FAIL;
  }

  if (matches.length === 0) {
    throw Object.assign(usageError(`Token ${name} is not declared${flags.theme && flags.theme !== 'all' ? ` in ${flags.theme}` : ''}.`, notFoundHint(root, name)), { exitCode: EXIT.FAIL });
  }

  heading(name, [plural(matches.length, 'declaration')]);
  const showResolved = matches.some((m) => m.resolved && m.value.toLowerCase() !== toHex(m.resolved));
  out(
    table(
      [
        { header: 'Source' },
        { header: 'Value', shrink: true, min: 16 },
        ...(showResolved ? [{ header: 'Resolved' }] : []),
        { header: 'Scope' },
        { header: 'Location' },
      ],
      matches.map((m) => [
        c.bold(m.source),
        `${m.resolved ? c.swatchPrefix(m.resolved) : ''}${m.value}`,
        ...(showResolved ? [m.resolved ? toHex(m.resolved) : c.dim('—')] : []),
        m.scope === 'root' ? c.dim('root') : c.magenta(m.scope),
        c.dim(`${m.file}:${m.line}`),
      ]),
    ),
  );
  out();
  return EXIT.OK;
}

/* ------------------------------------------------------------------------------------------ */
/* set                                                                                          */
/* ------------------------------------------------------------------------------------------ */

async function tokensSet(root, args, flags) {
  rejectExtraArgs(args, 2, SUBCOMMANDS.set.usage);
  const name = normalizeTokenName(args[0], 'set');
  const value = args[1];
  if (value === undefined) {
    throw usageError('Missing token value.', `Example: eui tokens set ${name} "#0057b8" --theme light`);
  }
  const problem = validateCssValue(value);
  if (problem) throw usageError(`Invalid value for ${name}: ${problem}`, 'Quote the value, e.g. "0 1px 2px rgba(0, 0, 0, 0.2)".');
  const newValue = value.trim();
  const scope = flags.scope ?? 'root';
  const targets = resolveTargets(root, flags.theme, { allowAll: true });

  const changes = [];
  const overrides = new Map();
  for (const target of targets) {
    const original = existsSync(target.path) ? readFileSync(target.path, 'utf8') : '';
    const decls = parseCss(original).declarations.filter((d) => d.name === name && d.scope === scope);
    if (decls.length === 0) {
      if (targets.length > 1) continue;
      const declared = whereDeclared(root, name);
      const otherScopes = readTokens(target.path).filter((d) => d.name === name).map((d) => d.scope);
      const hint = otherScopes.length
        ? `It is declared in scope ${[...new Set(otherScopes)].join(', ')}; pass --scope ${otherScopes[0]}.`
        : declared.length
          ? `It is declared in: ${declared.map((d) => d.label).join(', ')}. Pass --theme ${declared[0].label}${declared.length > 1 && declared[0].label !== 'foundation' ? ' (or --theme all)' : ''}.`
          : `${notFoundHint(root, name)} Use \`eui tokens add\` to declare a new token.`;
      throw usageError(`${name} is not declared in ${displayPath(root, target.path)}${scope !== 'root' ? ` (scope ${scope})` : ''}.`, hint);
    }
    let updated = original;
    for (const d of [...decls].sort((a, b) => b.valueStart - a.valueStart)) {
      updated = `${updated.slice(0, d.valueStart)}${newValue}${updated.slice(d.valueEnd)}`;
    }
    if (updated === original) continue;
    overrides.set(target.path, updated);
    changes.push({
      target,
      file: displayPath(root, target.path),
      original,
      updated,
      line: decls[0].line,
      oldValue: decls[0].value,
    });
  }

  if (targets.length > 1 && changes.length === 0 && !targets.some((t) => readTokens(t.path).some((d) => d.name === name && d.scope === scope))) {
    throw usageError(`${name} is not declared in any theme.`, notFoundHint(root, name));
  }

  // Contrast: compare every theme before and after, so only regressions this change causes block it.
  let contrast = null;
  const affectsColor = targets.some((t) => t.theme) || name.startsWith('--eui-color-');
  if (!flags['no-contrast-check'] && changes.length && affectsColor) {
    const pairs = await loadContrastPairs(root);
    const before = evaluateThemes(root, pairs);
    const after = evaluateThemes(root, pairs, { overrides });
    const { regressions, existing } = diffContrast(before, after);
    contrast = { checked: after.reduce((n, t) => n + t.results.length, 0), themes: after.length, regressions, existing };
  }

  const blocked = Boolean(contrast?.regressions.length) && !flags.force;
  const write = !flags['dry-run'] && !blocked && changes.length > 0;
  if (write) for (const ch of changes) writeFileAtomic(ch.target.path, ch.updated);

  if (flags.json) {
    out(
      JSON.stringify(
        {
          token: name,
          scope,
          value: newValue,
          dryRun: Boolean(flags['dry-run']),
          written: write,
          blocked,
          changes: changes.map((ch) => ({ file: ch.file, line: ch.line, oldValue: ch.oldValue, newValue })),
          contrast: contrast && {
            checked: contrast.checked,
            regressions: contrast.regressions.map(jsonPair),
            existing: contrast.existing.map(jsonPair),
          },
        },
        null,
        2,
      ),
    );
    return blocked ? EXIT.FAIL : EXIT.OK;
  }

  heading('eui tokens set', [name, targets.length > 1 ? 'all themes' : targets[0].label, scope !== 'root' ? `scope ${scope}` : '']);
  if (changes.length === 0) {
    status.info(`${name} already has the value ${c.bold(newValue)}; nothing to change.`);
    out();
    return EXIT.OK;
  }
  for (const ch of changes) {
    out(renderDiff(ch.file, ch.original, ch.updated));
    out();
  }
  printContrastOutcome(contrast, flags);

  if (blocked) {
    out(summaryLine('fail', [`Not written: ${plural(contrast.regressions.length, 'contrast regression')}`]));
    out(`  ${c.dim(sym.arrow)} Choose a value with more contrast, or pass --force to write it anyway.`);
  } else if (flags['dry-run']) {
    out(summaryLine('warn', ['Dry run', `${plural(changes.length, 'file')} would change`, 'nothing written']));
  } else {
    const forced = contrast?.regressions.length ? c.yellow(' (forced past contrast regressions)') : '';
    out(summaryLine('ok', [`Updated ${name} in ${plural(changes.length, 'file')}${forced}`]));
  }
  out();
  return blocked ? EXIT.FAIL : EXIT.OK;
}

const jsonPair = (p) => ({
  theme: p.theme,
  foreground: p.fg,
  background: p.bg,
  ratio: p.ratio === null ? null : Number(p.ratio.toFixed(2)),
  previousRatio: p.previousRatio === null ? null : Number(p.previousRatio.toFixed(2)),
  required: p.min,
  status: p.status,
  reason: p.reason,
});

const fmtRatio = (r) => (r === null || r === undefined ? '—' : `${r.toFixed(2)}:1`);

function printContrastOutcome(contrast, flags) {
  if (flags['no-contrast-check']) {
    status.warn(`Contrast check skipped ${c.dim('(--no-contrast-check)')}`);
    out();
    return;
  }
  if (!contrast) return;
  if (contrast.regressions.length === 0) {
    status.ok(`Contrast: ${contrast.checked} pairs across ${plural(contrast.themes, 'theme')}, no regressions`);
  } else {
    status.fail(`Contrast: ${plural(contrast.regressions.length, 'regression')} across ${contrast.checked} pairs`);
    out();
    out(
      table(
        [{ header: 'Theme' }, { header: 'Foreground' }, { header: 'Background' }, { header: 'Before', align: 'right' }, { header: 'After', align: 'right' }, { header: 'Needs', align: 'right' }],
        contrast.regressions.map((p) => [
          c.bold(p.theme),
          p.fg.replace('--eui-color-', ''),
          p.bg.replace('--eui-color-', ''),
          c.dim(fmtRatio(p.previousRatio)),
          p.status === 'unresolved' ? c.red('unresolved') : c.red(fmtRatio(p.ratio)),
          `${p.min}:1`,
        ]),
      ),
    );
  }
  if (contrast.existing.length) {
    out(`  ${c.dim(`${sym.arrow} ${plural(contrast.existing.length, 'pre-existing problem')} unchanged (see \`eui tokens contrast\`)`)}`);
  }
  out();
}

/* ------------------------------------------------------------------------------------------ */
/* add                                                                                          */
/* ------------------------------------------------------------------------------------------ */

function insertionPoint(text, sectionQuery) {
  const { declarations, comments, blocks } = parseCss(text);
  const rootBlocks = blocks.filter((b) => b.scope === 'root' && b.close !== -1);
  if (rootBlocks.length === 0) return { error: 'has no root-scope rule block' };

  const lineEnd = (offset) => {
    const nl = text.indexOf('\n', offset);
    return nl === -1 ? text.length : nl;
  };

  if (sectionQuery) {
    const q = sectionQuery.toLowerCase();
    const sectionComments = comments.filter((cm) => cm.depth >= 1 && cm.scope === 'root' && cm.ownLine);
    const comment = sectionComments.find((cm) => cm.text.toLowerCase().includes(q));
    if (!comment) {
      const names = [...new Set(sectionComments.map((cm) => cm.text.split(/[—–:.(]/)[0].trim()).filter(Boolean))];
      return { error: `has no section matching "${sectionQuery}"`, sections: names };
    }
    // Last declaration of the run that follows the comment (ends at a blank line or the next comment).
    let anchor = null;
    let cursor = comment.end;
    for (const d of declarations.filter((x) => x.start > comment.end && x.depth === comment.depth)) {
      const gap = text.slice(cursor, d.start);
      if (/\n[ \t]*\n/.test(gap) || /\n[ \t]*\/\*/.test(gap) || /[{}]/.test(gap)) break;
      anchor = d;
      cursor = d.end + 1;
    }
    if (anchor) return { offset: lineEnd(anchor.end), indent: indentationAt(text, anchor.start) };
    return { offset: lineEnd(comment.end), indent: indentationAt(text, comment.start) };
  }

  const block = rootBlocks[0];
  const inside = declarations.filter((d) => d.start > block.open && d.end <= block.close && d.depth === block.depth);
  const last = inside[inside.length - 1];
  if (last) return { offset: lineEnd(last.end), indent: indentationAt(text, last.start) };
  return { offset: block.open + 1, indent: '  ' };
}

function tokensAdd(root, args, flags) {
  rejectExtraArgs(args, 2, SUBCOMMANDS.add.usage);
  const name = normalizeTokenName(args[0], 'add');
  const value = args[1];
  if (value === undefined) throw usageError('Missing token value.', `Example: eui tokens add ${name} "12px"`);
  const problem = validateCssValue(value);
  if (problem) throw usageError(`Invalid value for ${name}: ${problem}`);
  const newValue = value.trim();
  const targets = resolveTargets(root, flags.theme, { allowAll: true });

  const changes = [];
  for (const target of targets) {
    const original = readFileSync(target.path, 'utf8');
    if (parseCss(original).declarations.some((d) => d.name === name)) {
      throw usageError(`${name} already exists in ${displayPath(root, target.path)}.`, `Use \`eui tokens set ${name} <value>${target.theme ? ` --theme ${target.theme}` : ''}\` to change it.`);
    }
    const point = insertionPoint(original, flags.section);
    if (point.error) {
      throw usageError(
        `${displayPath(root, target.path)} ${point.error}.`,
        point.sections?.length ? `Sections: ${point.sections.slice(0, 12).join(', ')}${point.sections.length > 12 ? ', …' : ''}` : '',
      );
    }
    const updated = `${original.slice(0, point.offset)}\n${point.indent}${name}: ${newValue};${original.slice(point.offset)}`;
    changes.push({ target, file: displayPath(root, target.path), original, updated });
  }

  const elsewhere = whereDeclared(root, name).filter((d) => !targets.some((t) => t.path === d.path));

  if (!flags['dry-run']) for (const ch of changes) writeFileAtomic(ch.target.path, ch.updated);

  if (flags.json) {
    out(JSON.stringify({ token: name, value: newValue, dryRun: Boolean(flags['dry-run']), files: changes.map((ch) => ch.file), alsoDeclaredIn: elsewhere.map((d) => d.label) }, null, 2));
    return EXIT.OK;
  }

  heading('eui tokens add', [name, targets.length > 1 ? 'all themes' : targets[0].label]);
  for (const ch of changes) {
    out(renderDiff(ch.file, ch.original, ch.updated));
    out();
  }
  if (elsewhere.length) {
    status.warn(`${name} is also declared in ${elsewhere.map((d) => d.label).join(', ')}; check which declaration wins in the cascade.`);
  }
  if (flags['dry-run']) out(summaryLine('warn', ['Dry run', `${plural(changes.length, 'file')} would change`, 'nothing written']));
  else out(summaryLine('ok', [`Added ${name} to ${plural(changes.length, 'file')}`]));
  out();
  return EXIT.OK;
}

/* ------------------------------------------------------------------------------------------ */
/* contrast                                                                                     */
/* ------------------------------------------------------------------------------------------ */

async function tokensContrast(root, args, flags) {
  rejectExtraArgs(args, 0, SUBCOMMANDS.contrast.usage);
  const themes = resolveTargets(root, flags.theme ?? 'all', { allowAll: true, defaultTarget: 'all' }).map((t) => {
    if (!t.theme) throw usageError('Contrast is checked per theme; the foundation file has no colour tokens.', 'Pass --theme <name> or --theme all.');
    return t.theme;
  });
  const pairs = await loadContrastPairs(root);
  const started = performance.now();
  const evaluated = evaluateThemes(root, pairs, { themes });

  const problems = evaluated.flatMap(({ theme, results }) => results.filter((r) => r.status !== 'pass').map((r) => ({ theme, ...r })));

  if (flags.json) {
    out(
      JSON.stringify(
        {
          pairs: pairs.length,
          summary: evaluated.map(({ theme, results }) => ({
            theme,
            checked: results.length,
            passed: results.filter((r) => r.status === 'pass').length,
            failed: results.filter((r) => r.status === 'fail').length,
            unresolved: results.filter((r) => r.status === 'unresolved').length,
          })),
          problems: problems.map(jsonPair),
          ...(flags.verbose ? { results: evaluated.map(({ theme, results }) => ({ theme, results: results.map((r) => jsonPair({ theme, ...r, previousRatio: null })) })) } : {}),
        },
        null,
        2,
      ),
    );
    return problems.length ? EXIT.FAIL : EXIT.OK;
  }

  heading('WCAG contrast', [plural(themes.length, 'theme'), `${pairs.length} pairs each`]);
  out(
    table(
      [
        { header: 'Theme' },
        { header: 'Pass', align: 'right' },
        { header: 'Fail', align: 'right' },
        { header: 'Unresolved', align: 'right' },
        { header: 'Closest pair' },
        { header: 'Status' },
      ],
      evaluated.map(({ theme, results }) => {
        const passed = results.filter((r) => r.status === 'pass');
        const failed = results.filter((r) => r.status === 'fail').length;
        const unresolved = results.filter((r) => r.status === 'unresolved').length;
        const closest = passed.sort((a, b) => a.ratio / a.min - b.ratio / b.min)[0];
        const ok = failed === 0 && unresolved === 0;
        return [
          c.bold(theme),
          String(passed.length),
          failed ? c.red(String(failed)) : c.dim('0'),
          unresolved ? c.yellow(String(unresolved)) : c.dim('0'),
          closest ? c.dim(`${closest.fg.replace('--eui-color-', '')} / ${closest.bg.replace('--eui-color-', '')}  ${closest.ratio.toFixed(2)}:1`) : c.dim('—'),
          ok ? c.green(`${sym.ok} pass`) : c.red(`${sym.fail} fail`),
        ];
      }),
    ),
  );
  out();

  if (problems.length) {
    out(c.bold('Problems'));
    out(
      table(
        [{ header: 'Theme' }, { header: 'Foreground' }, { header: 'Background' }, { header: 'Ratio', align: 'right' }, { header: 'Needs', align: 'right' }, { header: 'Detail', shrink: true }],
        problems.map((p) => [
          c.bold(p.theme),
          p.fg.replace('--eui-color-', ''),
          p.bg.replace('--eui-color-', ''),
          p.status === 'fail' ? c.red(fmtRatio(p.ratio)) : c.yellow('—'),
          `${p.min}:1`,
          p.status === 'fail' ? c.dim(`${p.fgHex} on ${p.bgHex}`) : c.yellow(p.reason),
        ]),
      ),
    );
    out();
  }

  if (flags.verbose) {
    for (const { theme, results } of evaluated) {
      out(c.bold(theme));
      out(
        table(
          [{ header: 'Foreground' }, { header: 'Background' }, { header: 'Ratio', align: 'right' }, { header: 'Needs', align: 'right' }, { header: '' }],
          results.map((r) => [
            `${c.swatchPrefix(r.fgRgb)}${r.fg.replace('--eui-color-', '')}`,
            `${c.swatchPrefix(r.bgRgb)}${r.bg.replace('--eui-color-', '')}`,
            fmtRatio(r.ratio),
            `${r.min}:1`,
            r.status === 'pass' ? c.green(sym.ok) : r.status === 'fail' ? c.red(sym.fail) : c.yellow(sym.warn),
          ]),
        ),
      );
      out();
    }
  }

  const elapsed = `${Math.round(performance.now() - started)}ms`;
  const total = themes.length * pairs.length;
  if (problems.length) {
    const failed = problems.filter((p) => p.status === 'fail').length;
    const unresolved = problems.length - failed;
    out(summaryLine('fail', [failed ? plural(failed, 'failing pair') : '', unresolved ? `${unresolved} unresolved` : '', `${total} checked`, c.dim(elapsed)]));
  } else {
    out(summaryLine('ok', [`All ${total} pairs meet WCAG 2.x minimums`, c.dim(elapsed)]));
  }
  out();
  return problems.length ? EXIT.FAIL : EXIT.OK;
}

/* ------------------------------------------------------------------------------------------ */
/* export                                                                                       */
/* ------------------------------------------------------------------------------------------ */

function resolveAll(tokens, scheme) {
  const resolved = new Map();
  const lookup = (n) => tokens.get(n);
  const expand = (value, seen = new Set()) =>
    value.replace(/var\(\s*(--eui-[a-z0-9-]+)\s*(?:,\s*([^()]*))?\)/gi, (whole, ref, fallback) => {
      if (seen.has(ref)) return whole;
      const raw = lookup(ref);
      if (raw === undefined) return fallback?.trim() ?? whole;
      return expand(raw, new Set([...seen, ref]));
    });
  for (const [name, value] of tokens) {
    let v = expand(value);
    if (/^light-dark\(/.test(v) || /^color-mix\(/.test(v)) {
      const r = resolveColor(v, { lookup, scheme });
      if (r.ok) v = toHex(r.color);
    }
    resolved.set(name, v);
  }
  return resolved;
}

function tokensExport(root, args, flags) {
  rejectExtraArgs(args, 0, SUBCOMMANDS.export.usage);
  const format = flags.format ?? 'json';
  const [target] = resolveTargets(root, flags.theme ?? 'light');
  const theme = target.theme;
  const scheme = theme ? themeScheme(readFileSync(themePath(root, theme), 'utf8')) : 'light';
  let tokens = layeredTokens(root, theme);
  if (flags.resolve && format !== 'dtcg') tokens = resolveAll(tokens, scheme);
  const label = theme ?? 'foundation';
  const banner = `Generated by @enterprise-ui/cli from ${theme ? `src/themes/${theme}.css and ` : ''}src/tokens/tokens.css. Do not edit.`;

  let output;
  let unconverted = [];
  if (format === 'json') {
    output = `${JSON.stringify(Object.fromEntries(tokens), null, 2)}\n`;
  } else if (format === 'dtcg') {
    const result = toDtcg(tokens, { scheme, theme: label });
    unconverted = result.unconverted;
    output = `${JSON.stringify(result.document, null, 2)}\n`;
  } else if (format === 'css') {
    const selector = theme ? `:root,\n[data-eui-theme='${theme}']` : ':root';
    output = `/* ${banner} */\n${selector} {\n${[...tokens].map(([k, v]) => `  ${k}: ${v};`).join('\n')}\n}\n`;
  } else if (format === 'scss') {
    output = `// ${banner}\n${[...tokens].map(([k, v]) => `$${k.slice(2)}: ${v};`).join('\n')}\n`;
  } else {
    const entries = [...tokens].map(([k, v]) => `  '${k}': ${JSON.stringify(v)},`);
    output = `// ${banner}\nexport const euiTokens = {\n${entries.join('\n')}\n} as const;\n\nexport type EuiTokenName = keyof typeof euiTokens;\n`;
  }

  if (unconverted.length) {
    printWarning(
      `${plural(unconverted.length, 'token')} had no DTCG equivalent and kept their CSS value in $extensions: ${unconverted.slice(0, 5).join(', ')}${unconverted.length > 5 ? ', …' : ''}`,
    );
  }

  if (flags.out) {
    const path = resolve(flags.out);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, output, 'utf8');
    if (flags.json) {
      out(JSON.stringify({ file: path, format, theme: label, tokens: tokens.size, unconverted }, null, 2));
    } else {
      out(summaryLine('ok', [`Exported ${tokens.size} tokens`, `${label}, ${format}`, c.cyan(flags.out)]));
    }
  } else {
    process.stdout.write(output);
  }
  return EXIT.OK;
}
