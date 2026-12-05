/**
 * `eui validate` (alias: check)
 * Checks component folders against docs/component-conventions.md.
 *
 * Suppressions:
 *   - CSS:  `/* eui-ignore css/hardcoded-color *\/` on the line, or alone on the line above.
 *   - TSX:  `// eui-ignore react/forward-ref` anywhere in the component file.
 *   - eui.config.json at the repository root:
 *       { "validate": { "rules": { "<rule>": "off" | "warning" | "error" },
 *                       "ignore": { "<rule>": ["<slug>", ...] },
 *                       "portalOnly": ["<slug>"], "internal": ["<slug>"] } }
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { EXIT, parseArgs, renderHelp, usageError } from '../utils/args.mjs';
import { displayPath, writeFileAtomic } from '../utils/files.mjs';
import {
  COMPONENT_KINDS,
  describeComponent,
  discoverThemes,
  findIndexSection,
  findRepoRoot,
  foundationPath,
  listComponentDirs,
  parsePropsInterface,
  readIndexSections,
  readRegistry,
  readTokens,
  themePath,
} from '../utils/repo.mjs';
import { c, formatDuration, heading, out, plural, status, summaryLine, sym, table, visibleLength } from '../utils/ui.mjs';

/** Components that render only into a portal and so take no ref (docs/component-conventions.md). */
const DEFAULT_PORTAL_ONLY = [
  'alert-dialog',
  'barcode-scanner-dialog',
  'color-palette-popover',
  'dialog',
  'lightbox',
  'message-popover',
  'popover',
  'responsive-popover',
  'toast',
  'tooltip',
  'user-settings-dialog',
  'value-help',
  'view-settings-dialog',
];

/** Internal helper folders that are not standalone public components. */
const DEFAULT_INTERNAL = ['chart-core', 'listbox', 'navigation-item'];

export const RULES = {
  'layout/component-file': { severity: 'error', description: 'Folder has a component .tsx named after it' },
  'layout/barrel': { severity: 'error', description: 'index.ts exists and re-exports the component file' },
  'layout/root-export': { severity: 'warning', description: 'Folder is re-exported from src/index.ts', fixable: true },
  'react/props-interface': { severity: 'error', description: 'Exports a <Name>Props interface or type' },
  'react/props-jsdoc': { severity: 'warning', description: 'Every declared prop has a JSDoc description' },
  'react/forward-ref': { severity: 'warning', description: 'Uses forwardRef with a named function (portal-only and generic components exempt)' },
  'react/class-merge': { severity: 'warning', description: 'Merges className with cx(...) rather than string concatenation' },
  'react/rest-spread': { severity: 'warning', description: 'Spreads the remaining props (...rest) onto the root element' },
  'css/hardcoded-color': { severity: 'error', description: 'No hex, rgb() or hsl() colour literals outside var() fallbacks' },
  'css/unknown-token': { severity: 'error', description: 'Every var(--eui-*) is defined in tokens, themes or the component' },
  'css/rtl-logical-props': { severity: 'warning', description: 'Logical properties instead of physical left/right', fixable: true },
  'a11y/axe-test': { severity: 'warning', description: 'A test renders the component and runs axeViolations(...)' },
  'docs/example-exists': { severity: 'warning', description: 'Examples folder exists and each example exports title and description' },
  'docs/registry-entry': { severity: 'warning', description: 'Component is documented in docs/src/registry.ts' },
};

export const OPTIONS = {
  kind: { type: 'string', value: 'kind', choices: ['components', 'layouts', 'patterns', 'all'], description: 'Folders to check', default: 'components' },
  severity: { type: 'string', value: 'level', choices: ['error', 'warning', 'all'], description: 'Only report this severity', default: 'all' },
  rule: { type: 'string', short: 'r', value: 'id', multiple: true, description: 'Only run these rules (repeatable)' },
  strict: { type: 'boolean', description: 'Exit with code 1 when there are warnings' },
  summary: { type: 'boolean', description: 'Print only the per-rule summary' },
  fix: { type: 'boolean', description: 'Fix layout/root-export and css/rtl-logical-props issues' },
  'dry-run': { type: 'boolean', short: 'n', description: 'With --fix, show fixes without writing' },
};

function help() {
  return renderHelp({
    title: 'eui validate',
    summary: 'Check components against docs/component-conventions.md',
    usage: ['eui validate [slug ...] [options]'],
    options: OPTIONS,
    sections: [
      {
        title: 'Rules',
        rows: Object.entries(RULES).map(([id, r]) => [
          id,
          `${r.severity === 'error' ? c.red('error  ') : c.yellow('warning')} ${r.description}${r.fixable ? c.dim(' (fixable)') : ''}`,
        ]),
      },
    ],
    examples: ['eui validate button dialog', 'eui validate --severity error', 'eui validate --kind all --summary', 'eui validate --rule css/rtl-logical-props --fix --dry-run'],
    notes: [
      'Suppress a finding with /* eui-ignore <rule> */ in CSS or // eui-ignore <rule> in the component file,',
      'or configure rules in eui.config.json at the repository root (see cli/README.md).',
    ],
  });
}

function loadConfig(root) {
  const path = join(root, 'eui.config.json');
  if (!existsSync(path)) return {};
  try {
    return JSON.parse(readFileSync(path, 'utf8')).validate ?? {};
  } catch (error) {
    throw usageError(`eui.config.json is not valid JSON: ${error.message}`);
  }
}

export async function runValidate(argv) {
  const { positionals, flags } = parseArgs(argv, OPTIONS, 'eui validate');
  if (flags.help) {
    out(help());
    return EXIT.OK;
  }
  if (flags['dry-run'] && !flags.fix) throw usageError('--dry-run only applies together with --fix.');
  for (const id of flags.rule ?? []) {
    if (!RULES[id]) throw usageError(`Unknown rule "${id}".`, `Rules: ${Object.keys(RULES).join(', ')}`);
  }

  const started = performance.now();
  const root = findRepoRoot(flags.cwd);
  const { targets, results, context, kinds } = validateRepository(root, { kind: flags.kind, slugs: positionals, rules: flags.rule });

  let fixes = [];
  if (flags.fix) fixes = applyFixes(root, results, context, { write: !flags['dry-run'] });

  const severity = flags.severity ?? 'all';
  const visible = results.map((r) => ({ ...r, issues: severity === 'all' ? r.issues : r.issues.filter((i) => i.severity === severity) }));
  const count = (sev) => visible.reduce((n, r) => n + r.issues.filter((i) => i.severity === sev).length, 0);
  const errors = count('error');
  const warnings = count('warning');
  const clean = visible.filter((r) => r.issues.length === 0).length;
  const byRule = new Map();
  for (const r of visible) for (const i of r.issues) {
    const entry = byRule.get(i.rule) ?? { rule: i.rule, severity: i.severity, count: 0, components: new Set() };
    entry.count++;
    entry.components.add(r.slug);
    byRule.set(i.rule, entry);
  }
  const ruleRows = [...byRule.values()].sort((a, b) => (a.severity === b.severity ? b.count - a.count : a.severity === 'error' ? -1 : 1));
  const failed = errors > 0 || (flags.strict && warnings > 0);

  if (flags.json) {
    out(
      JSON.stringify(
        {
          checked: targets.length,
          clean,
          errors,
          warnings,
          rules: ruleRows.map(({ components, ...r }) => ({ ...r, components: components.size })),
          components: visible.filter((r) => r.issues.length).map((r) => ({ kind: r.kind, slug: r.slug, issues: r.issues })),
          fixes,
        },
        null,
        2,
      ),
    );
    return failed ? EXIT.FAIL : EXIT.OK;
  }

  heading('eui validate', [plural(targets.length, kinds.length === 1 && !positionals.length ? kinds[0].replace(/s$/, '') : 'folder'), plural(flags.rule?.length ?? Object.keys(RULES).length, 'rule')]);

  if (!flags.summary) {
    const rowsFor = (r) =>
      [...r.issues]
        .sort((a, b) => (a.severity === b.severity ? (a.file ?? '').localeCompare(b.file ?? '') || (a.line ?? 0) - (b.line ?? 0) : a.severity === 'error' ? -1 : 1))
        .map((i) => [
          i.severity === 'error' ? c.red(`${sym.fail} error`) : c.yellow(`${sym.warn} warn`),
          i.message,
          c.dim(i.file ? `${i.file.split('/').pop()}${i.line ? `:${i.line}` : ''}` : ''),
          c.dim(i.rule),
        ]);
    const blocks = visible.filter((r) => r.issues.length).map((r) => ({ r, rows: rowsFor(r) }));
    const all = blocks.flatMap((b) => b.rows);
    const widest = (i) => Math.max(0, ...all.map((row) => visibleLength(row[i])));
    const columns = [{ width: widest(0) }, { shrink: true, min: 30, width: widest(1) }, { width: widest(2) }, {}];
    for (const { r, rows } of blocks) {
      out(`${c.bold(r.slug)}  ${c.dim(`src/${r.kind}/${r.slug}`)}`);
      out(table(columns, rows, { header: false }));
      out();
    }
  }

  if (fixes.length) {
    const verb = flags['dry-run'] ? 'Would fix' : 'Fixed';
    out(c.bold(`${verb} ${plural(fixes.length, 'issue')}`));
    out(table([{}, {}, {}], fixes.map((f) => [c.green(sym.ok), f.description, c.dim(f.file)]), { header: false }));
    out();
  }

  if (ruleRows.length) {
    out(c.bold('Summary by rule'));
    out(
      table(
        [{ header: 'Rule' }, { header: 'Severity' }, { header: 'Issues', align: 'right' }, { header: 'Components', align: 'right' }],
        ruleRows.map((e) => [c.cyan(e.rule), e.severity === 'error' ? c.red('error') : c.yellow('warning'), String(e.count), String(e.components.size)]),
      ),
    );
    out();
  }

  const elapsed = c.dim(formatDuration(performance.now() - started));
  if (errors === 0 && warnings === 0) {
    out(summaryLine('ok', [`${plural(targets.length, 'component')} checked, all clean`, elapsed]));
  } else {
    out(
      summaryLine(failed ? 'fail' : 'warn', [
        errors ? c.red(plural(errors, 'error')) : '0 errors',
        warnings ? c.yellow(plural(warnings, 'warning')) : '0 warnings',
        `${clean} of ${targets.length} clean`,
        elapsed,
      ]),
    );
    if (!flags.fix && results.some((r) => r.issues.some((i) => RULES[i.rule].fixable))) {
      status.note(c.dim('Some issues can be fixed automatically: eui validate --fix --dry-run'));
    }
  }
  out();
  return failed ? EXIT.FAIL : EXIT.OK;
}

/**
 * Runs the rules over the repository (or the given folders) with eui.config.json applied.
 * Returns { targets, results: [{ kind, slug, issues }], context, kinds }.
 */
export function validateRepository(root, { kind = 'components', slugs = [], rules } = {}) {
  const config = loadConfig(root);
  const portalOnly = new Set([...DEFAULT_PORTAL_ONLY, ...(config.portalOnly ?? [])]);
  const internal = new Set([...DEFAULT_INTERNAL, ...(config.internal ?? [])]);
  const severityOf = (rule) => {
    const configured = config.rules?.[rule];
    if (configured === 'off' || configured === 'warning' || configured === 'error') return configured;
    return RULES[rule].severity;
  };

  const kinds = kind === 'all' ? COMPONENT_KINDS : [kind];
  let targets = kinds.flatMap((k) => listComponentDirs(root, k).filter((slug) => !internal.has(slug)).map((slug) => ({ kind: k, slug })));
  if (slugs.length) {
    const everything = COMPONENT_KINDS.flatMap((k) => listComponentDirs(root, k).map((slug) => ({ kind: k, slug })));
    targets = slugs.map((query) => {
      const slug = query.replace(/^src\/(components|layouts|patterns)\//, '').replace(/\/$/, '');
      const found = everything.find((t) => t.slug === slug);
      if (!found) {
        throw usageError(`No component folder named "${query}".`, 'Pass folder names from src/components, src/layouts or src/patterns (e.g. button, data-grid).');
      }
      return found;
    });
  }

  const context = buildContext(root);
  const results = targets.map(({ kind: k, slug }) => {
    const issues = validateComponent(root, k, slug, context, { portalOnly })
      .filter((i) => !(rules && !rules.includes(i.rule)))
      .filter((i) => !(config.ignore?.[i.rule] ?? []).includes(slug))
      .map((i) => ({ ...i, severity: severityOf(i.rule) }))
      .filter((i) => i.severity !== 'off');
    return { kind: k, slug, issues };
  });
  return { targets, results, context, kinds };
}

/* ------------------------------------------------------------------------------------------ */
/* Shared repository context                                                                    */
/* ------------------------------------------------------------------------------------------ */

function walk(dir, predicate, found = []) {
  if (!existsSync(dir)) return found;
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry.startsWith('.')) continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, predicate, found);
    else if (predicate(entry)) found.push(full);
  }
  return found;
}

function buildContext(root) {
  const defined = new Set(readTokens(foundationPath(root)).map((d) => d.name));
  for (const theme of discoverThemes(root)) for (const d of readTokens(themePath(root, theme))) defined.add(d.name);
  // Tokens declared by global stylesheets (src/styles) count as defined too.
  for (const file of walk(join(root, 'src', 'styles'), (f) => f.endsWith('.css'))) {
    for (const d of readTokens(file)) defined.add(d.name);
  }

  // JSX tags rendered by test files that run axe.
  const axeTags = new Set();
  const testFiles = [
    ...walk(join(root, 'src'), (f) => /\.test\.tsx?$/.test(f)),
    ...walk(join(root, 'tests', 'unit'), (f) => /\.test\.tsx?$/.test(f)),
    ...walk(join(root, 'tests', 'studio'), (f) => /\.test\.tsx?$/.test(f)),
  ];
  for (const file of testFiles) {
    const text = readFileSync(file, 'utf8');
    if (!text.includes('axeViolations')) continue;
    for (const m of text.matchAll(/<([A-Z][A-Za-z0-9]*)[\s/>]/g)) axeTags.add(m[1]);
  }

  const indexPath = join(root, 'src', 'index.ts');
  return {
    defined,
    axeTags,
    indexPath,
    indexText: existsSync(indexPath) ? readFileSync(indexPath, 'utf8') : '',
    registry: readRegistry(root),
  };
}

/* ------------------------------------------------------------------------------------------ */
/* Rules                                                                                        */
/* ------------------------------------------------------------------------------------------ */

const PHYSICAL = [
  { re: /\b(padding|margin)-(left|right)\s*:/, fix: (m) => `${m[1]}-inline-${m[2] === 'left' ? 'start' : 'end'}:` },
  { re: /\bborder-(left|right)(-(?:width|style|color))?\s*:/, fix: (m) => `border-inline-${m[1] === 'left' ? 'start' : 'end'}${m[2] ?? ''}:` },
  { re: /\bborder-(top|bottom)-(left|right)-radius\s*:/, fix: (m) => `border-${m[1] === 'top' ? 'start' : 'end'}-${m[2] === 'left' ? 'start' : 'end'}-radius:` },
  { re: /\btext-align\s*:\s*(left|right)\b/, fix: (m) => `text-align: ${m[1] === 'left' ? 'start' : 'end'}` },
  { re: /\bfloat\s*:\s*(left|right)\b/, fix: (m) => `float: inline-${m[1] === 'left' ? 'start' : 'end'}` },
  { re: /(^|[\s;{])(left|right)\s*:/, fix: null },
];

function stripCssComments(lines) {
  let inComment = false;
  return lines.map((original) => {
    let line = original;
    const ignores = [...original.matchAll(/eui-ignore\s+([\w/-]+)/g)].map((m) => m[1]);
    if (inComment) {
      const end = line.indexOf('*/');
      if (end === -1) return { code: '', ignores, original };
      line = line.slice(end + 2);
      inComment = false;
    }
    while (line.includes('/*')) {
      const start = line.indexOf('/*');
      const end = line.indexOf('*/', start + 2);
      if (end === -1) {
        line = line.slice(0, start);
        inComment = true;
        break;
      }
      line = line.slice(0, start) + line.slice(end + 2);
    }
    return { code: line, ignores, original };
  });
}

/** Removes var(...) calls (including nested fallbacks) so literals inside fallbacks are not flagged. */
function withoutVarCalls(text) {
  let result = '';
  let i = 0;
  while (i < text.length) {
    if (text.startsWith('var(', i)) {
      let depth = 0;
      let j = i + 3;
      for (; j < text.length; j++) {
        if (text[j] === '(') depth++;
        else if (text[j] === ')' && --depth === 0) break;
      }
      result += 'var()';
      i = j + 1;
    } else {
      result += text[i++];
    }
  }
  return result;
}

function validateComponent(root, kind, slug, context, { portalOnly }) {
  const comp = describeComponent(root, kind, slug);
  const rel = (file) => displayPath(root, join(comp.dir, file));
  const issues = [];
  const add = (rule, message, file = null, line = null) => issues.push({ rule, message, file, line });

  // Layout
  if (!comp.mainFile) add('layout/component-file', `No component .tsx file found (expected ${comp.name}.tsx).`);
  if (!comp.files.includes('index.ts')) {
    add('layout/barrel', 'Missing index.ts barrel.');
  } else if (comp.mainFile && !new RegExp(`from\\s+['"]\\./${comp.name}['"]`).test(comp.indexText)) {
    add('layout/barrel', `index.ts does not re-export ./${comp.name}.`, rel('index.ts'));
  }
  if (context.indexText && !new RegExp(`['"]\\./${kind}/${slug}['"]`).test(context.indexText)) {
    add('layout/root-export', `Not re-exported from src/index.ts (./${kind}/${slug}).`, 'src/index.ts');
  }

  // React
  const componentVars = new Set();
  for (const f of comp.tsx) {
    for (const m of readFileSync(join(comp.dir, f), 'utf8').matchAll(/--eui-[a-z0-9-]+/gi)) componentVars.add(m[0]);
  }
  if (comp.mainFile) {
    const file = rel(comp.mainFile);
    const source = readFileSync(join(comp.dir, comp.mainFile), 'utf8');
    const ignored = new Set([...source.matchAll(/eui-ignore\s+([\w/-]+)/g)].map((m) => m[1]));
    const addTsx = (rule, message) => {
      if (!ignored.has(rule)) add(rule, message, file);
    };

    const { interfaceName, props } = parsePropsInterface(source, comp.name);
    if (!interfaceName) {
      addTsx('react/props-interface', `Missing exported ${comp.name}Props interface or type.`);
    } else {
      const undocumented = props.filter((p) => !p.hasJsDoc).map((p) => p.name);
      if (undocumented.length) {
        addTsx('react/props-jsdoc', `${interfaceName}: ${plural(undocumented.length, 'prop')} without JSDoc (${undocumented.slice(0, 4).join(', ')}${undocumented.length > 4 ? ', …' : ''}).`);
      }
    }

    const generic =
      new RegExp(`export\\s+function\\s+${comp.name}\\s*<`).test(source) ||
      new RegExp(`export\\s+const\\s+${comp.name}\\s*=\\s*<`).test(source) ||
      new RegExp(`export\\s+const\\s+${comp.name}\\s*=\\s*forwardRef[\\s\\S]{0,400}?\\)\\s*as\\s*<`).test(source);
    if (!portalOnly.has(slug) && !generic) {
      if (!/\bforwardRef\s*[<(]/.test(source)) {
        addTsx('react/forward-ref', 'Does not use forwardRef.');
      } else if (/\bforwardRef\s*(<[^>]*(?:<[^>]*>[^>]*)*>)?\s*\(\s*(\(|[A-Za-z_$][\w$]*\s*=>)/.test(source)) {
        addTsx('react/forward-ref', 'forwardRef receives an arrow function; pass a named function for React DevTools.');
      }
    }

    if (/className=\{`[^`]*\$\{\s*className\s*\}/.test(source) || /\[[^\]]*\bclassName\b[^\]]*\]\s*\.\s*join\(/.test(source)) {
      addTsx('react/class-merge', 'Concatenates className by hand; use cx(styles.root, …, className).');
    } else if (/[{,]\s*className\s*[,}]/.test(source) && [...source.matchAll(/\bclassName\b(?!\s*[=:?])/g)].length < 2) {
      addTsx('react/class-merge', 'Destructures className but never applies it.');
    }

    const restNames = [...source.matchAll(/\.\.\.([A-Za-z_$][\w$]*)\s*\}\s*[,:)=]/g)].map((m) => m[1]);
    const spreads = (name) => new RegExp(`\\{\\s*\\.\\.\\.${name}\\s*\\}`).test(source) || [...source.matchAll(new RegExp(`\\.\\.\\.${name}\\b`, 'g'))].length >= 2;
    if (restNames.length === 0 && !/\{\s*\.\.\.[A-Za-z_$][\w$]*\s*\}/.test(source)) {
      if (!portalOnly.has(slug)) addTsx('react/rest-spread', 'Does not spread remaining props onto the root element.');
    } else if (restNames.length && !restNames.some(spreads)) {
      addTsx('react/rest-spread', `Collects ...${restNames[0]} but never spreads it onto an element.`);
    }
  }

  // CSS
  for (const cssFile of comp.files.filter((f) => f.endsWith('.module.css'))) {
    const file = rel(cssFile);
    const lines = stripCssComments(readFileSync(join(comp.dir, cssFile), 'utf8').split(/\r?\n/));
    lines.forEach(({ code }, idx) => {
      const ignores = new Set([...lines[idx].ignores, ...(idx > 0 && lines[idx - 1].code.trim() === '' ? lines[idx - 1].ignores : [])]);
      const lineNo = idx + 1;
      const isCustomProperty = /^\s*--[\w-]+\s*:/.test(code);
      const stripped = withoutVarCalls(code).replace(/url\([^)]*\)/g, 'url()');

      if (!isCustomProperty && !ignores.has('css/hardcoded-color')) {
        const literal = stripped.match(/#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?)\(\s*[\d.]/);
        if (literal) {
          add('css/hardcoded-color', `Colour literal "${literal[0].startsWith('#') ? literal[0] : `${literal[0].split('(')[0]}(…)`}"; use a --eui-* colour token.`, file, lineNo);
        }
      }

      if (!ignores.has('css/unknown-token')) {
        for (const m of code.matchAll(/var\(\s*(--eui-[a-z0-9-]+)\s*(,)?/gi)) {
          const name = m[1];
          if (!context.defined.has(name) && !componentVars.has(name) && !m[2]) {
            add('css/unknown-token', `${name} is not defined in tokens.css, themes or the component.`, file, lineNo);
          }
        }
      }

      if (!ignores.has('css/rtl-logical-props')) {
        for (const rule of PHYSICAL) {
          const m = code.match(rule.re);
          if (!m) continue;
          const property = m[0].replace(/^[\s;{]+/, '').replace(/\s*:.*$/, '');
          const message = rule.fix
            ? `Physical "${m[0].trim().replace(/:$/, '')}"; use ${rule.fix(m).replace(/:$/, '')}.`
            : `Physical "${property}" offset; prefer inset-inline-${property === 'left' ? 'start' : 'end'} for RTL.`;
          add('css/rtl-logical-props', message, file, lineNo);
          break;
        }
      }
    });
  }

  // Accessibility tests
  const names = new Set([comp.name, ...comp.exports].filter((n) => /^[A-Z]/.test(n)));
  if (![...names].some((n) => context.axeTags.has(n))) {
    add('a11y/axe-test', `No test renders ${comp.name} and runs axeViolations(...).`);
  }

  // Docs
  const entry = context.registry.find((e) => e.slug === slug) ?? context.registry.find((e) => e.components.some((n) => names.has(n)));
  if (!entry) add('docs/registry-entry', `${comp.name} is not documented in docs/src/registry.ts.`, 'docs/src/registry.ts');
  const exampleSlug = entry?.examples ?? entry?.slug ?? slug;
  const exampleDir = join(root, 'examples', exampleSlug);
  const examples = existsSync(exampleDir) ? readdirSync(exampleDir).filter((f) => f.endsWith('.tsx')) : [];
  if (!examples.length) {
    add('docs/example-exists', `No examples in examples/${exampleSlug}/.`);
  } else {
    // The convention asks for at least one example that exports both title and description.
    const documented = examples.some((f) => {
      const text = readFileSync(join(exampleDir, f), 'utf8');
      return ['title', 'description'].every((k) => new RegExp(`export\\s+const\\s+${k}\\b`).test(text));
    });
    if (!documented) {
      add('docs/example-exists', `No example in examples/${exampleSlug}/ exports both title and description.`, `examples/${exampleSlug}/${examples[0]}`);
    }
  }

  return issues;
}

/* ------------------------------------------------------------------------------------------ */
/* Fixes                                                                                        */
/* ------------------------------------------------------------------------------------------ */

function applyFixes(root, results, context, { write }) {
  const fixes = [];
  const cssEdits = new Map();
  let indexText = context.indexText;

  for (const r of results) {
    for (const issue of r.issues) {
      if (issue.rule === 'css/rtl-logical-props' && issue.file && issue.line) {
        const path = join(root, issue.file);
        const lines = cssEdits.get(path) ?? readFileSync(path, 'utf8').split('\n');
        const original = lines[issue.line - 1];
        for (const rule of PHYSICAL) {
          if (!rule.fix) continue;
          const m = original.match(rule.re);
          if (m) {
            lines[issue.line - 1] = original.replace(rule.re, rule.fix(m));
            cssEdits.set(path, lines);
            fixes.push({ rule: issue.rule, file: `${issue.file}:${issue.line}`, description: `${m[0].trim().replace(/:$/, '')} → ${rule.fix(m).replace(/:$/, '')}` });
            break;
          }
        }
      }
      if (issue.rule === 'layout/root-export' && indexText) {
        const entry = context.registry.find((e) => e.slug === r.slug);
        const line = `export * from './${r.kind}/${r.slug}';`;
        const sections = readIndexSections(indexText);
        const section = entry?.category ? findIndexSection(sections, entry.category) : null;
        const lines = indexText.split('\n');
        if (section) lines.splice(section.lastExportLine + 1, 0, line);
        else lines.push(line);
        indexText = lines.join('\n');
        fixes.push({ rule: issue.rule, file: 'src/index.ts', description: `Added ${line}${section ? ` under // ${section.title}` : ''}` });
      }
    }
  }

  if (write) {
    for (const [path, lines] of cssEdits) writeFileAtomic(path, lines.join('\n'));
    if (indexText !== context.indexText) writeFileAtomic(context.indexPath, indexText);
  }
  for (const r of results) {
    const fixed = new Set(fixes.map((f) => f.file));
    r.issues = r.issues.filter(
      (i) => !((i.rule === 'css/rtl-logical-props' && fixed.has(`${i.file}:${i.line}`)) || (i.rule === 'layout/root-export' && fixes.some((f) => f.rule === i.rule && f.description.includes(`/${r.slug}';`)))),
    );
  }
  return fixes;
}
