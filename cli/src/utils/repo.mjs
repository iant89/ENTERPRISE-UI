/**
 * Knowledge of the ENTERPRISE-UI repository layout: root discovery, themes, design tokens,
 * component folders, TypeScript props interfaces, the docs registry and src/index.ts sections.
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { usageError } from './args.mjs';
import { parseCss } from './css.mjs';

export const PREFERRED_THEME_ORDER = [
  'light',
  'dark',
  'high-contrast',
  'sap-horizon',
  'sap-horizon-dark',
  'sap-fiori-3',
  'sap-fiori-3-dark',
];

export const DEFAULT_CATEGORIES = ['Layout', 'Navigation', 'Buttons', 'Forms', 'Data display', 'Charts', 'Feedback', 'Patterns'];

export const COMPONENT_KINDS = ['components', 'layouts', 'patterns'];

const readText = (path) => readFileSync(path, 'utf8');

/**
 * Walks upward from `start` to the repository root: a directory with src/tokens/tokens.css, or a
 * package.json named @enterprise-ui/react.
 */
export function findRepoRoot(explicit) {
  const start = resolve(explicit || process.cwd());
  if (explicit && !existsSync(start)) {
    throw usageError(`Path does not exist: ${explicit}`, 'Pass --cwd <path-to-ENTERPRISE-UI>.');
  }
  let dir = start;
  for (;;) {
    if (existsSync(join(dir, 'src', 'tokens', 'tokens.css'))) return dir;
    const pkgPath = join(dir, 'package.json');
    if (existsSync(pkgPath)) {
      try {
        if (JSON.parse(readText(pkgPath)).name === '@enterprise-ui/react') return dir;
      } catch {
        // Not a usable package.json; keep walking.
      }
    }
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  throw usageError(
    `No ENTERPRISE-UI repository found at or above ${start}.`,
    'Run eui inside the repository, or pass --cwd <path-to-ENTERPRISE-UI>.',
  );
}

export const foundationPath = (root) => join(root, 'src', 'tokens', 'tokens.css');
export const themePath = (root, theme) => join(root, 'src', 'themes', `${theme}.css`);

/** Theme names: every src/themes/*.css (not CSS modules) that declares a [data-eui-theme=...] block. */
export function discoverThemes(root) {
  const dir = join(root, 'src', 'themes');
  if (!existsSync(dir)) return [];
  const found = readdirSync(dir)
    .filter((f) => f.endsWith('.css') && !f.endsWith('.module.css'))
    .filter((f) => /data-eui-theme\s*=/.test(readText(join(dir, f))))
    .map((f) => f.replace(/\.css$/, ''));
  const rank = (name) => {
    const i = PREFERRED_THEME_ORDER.indexOf(name);
    return i === -1 ? PREFERRED_THEME_ORDER.length : i;
  };
  return found.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

/** 'dark' when the theme declares `color-scheme: dark`, otherwise 'light'. */
export function themeScheme(cssText) {
  return /color-scheme\s*:\s*dark/.test(cssText) ? 'dark' : 'light';
}

/**
 * Resolves a --theme value to a list of { label, path } targets.
 * Accepts a theme name, `foundation`, or `all` (when allowAll).
 */
export function resolveTargets(root, theme, { allowAll = false, includeFoundationInAll = false, defaultTarget = 'foundation' } = {}) {
  const themes = discoverThemes(root);
  const value = theme ?? defaultTarget;
  const foundation = { label: 'foundation', path: foundationPath(root), theme: null };
  if (value === 'foundation') return [foundation];
  if (value === 'all') {
    if (!allowAll) throw usageError('--theme all is not supported here.', `Choose one of: foundation, ${themes.join(', ')}.`);
    const list = themes.map((t) => ({ label: t, path: themePath(root, t), theme: t }));
    return includeFoundationInAll ? [foundation, ...list] : list;
  }
  if (!themes.includes(value)) {
    throw usageError(
      `Unknown theme "${value}".`,
      `Available: foundation, ${themes.join(', ')}${allowAll ? ', all' : ''}.`,
    );
  }
  return [{ label: value, path: themePath(root, value), theme: value }];
}

/** Parsed token declarations of a CSS file, with an optional in-memory text override. */
export function readTokens(path, text) {
  const source = text ?? (existsSync(path) ? readText(path) : '');
  return parseCss(source).declarations.filter((d) => d.name.startsWith('--eui-'));
}

/** Map of root-scope token values (last declaration wins, as in the cascade). */
export function rootTokenMap(path, text) {
  const map = new Map();
  for (const d of readTokens(path, text)) if (d.scope === 'root') map.set(d.name, d.value);
  return map;
}

/**
 * Effective root-scope tokens for a theme, layered as the cascade applies them:
 * foundation (tokens.css) → light.css (declared on :root) → the theme itself.
 * `overrides` maps file paths to in-memory text (for previews before writing).
 */
export function layeredTokens(root, theme, overrides = new Map()) {
  const text = (p) => overrides.get(p);
  const merged = new Map(rootTokenMap(foundationPath(root), text(foundationPath(root))));
  if (theme) {
    const lightFile = themePath(root, 'light');
    if (theme !== 'light' && existsSync(lightFile)) {
      for (const [k, v] of rootTokenMap(lightFile, text(lightFile))) merged.set(k, v);
    }
    for (const [k, v] of rootTokenMap(themePath(root, theme), text(themePath(root, theme)))) merged.set(k, v);
  }
  return merged;
}

/* ------------------------------------------------------------------------------------------ */
/* Components                                                                                   */
/* ------------------------------------------------------------------------------------------ */

export function listComponentDirs(root, kind = 'components') {
  const base = join(root, 'src', kind);
  if (!existsSync(base)) return [];
  return readdirSync(base)
    .filter((entry) => statSync(join(base, entry)).isDirectory())
    .sort();
}

export function toKebabCase(text) {
  return String(text)
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1-$2')
    .replace(/[\s_]+/g, '-')
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

/** PascalCase from kebab/snake/space text. Already-PascalCase input is kept as typed (AIButton stays AIButton). */
export function toPascalCase(text) {
  const value = String(text).trim();
  if (/^[A-Z][A-Za-z0-9]*$/.test(value)) return value;
  return toKebabCase(value)
    .split('-')
    .filter(Boolean)
    .map((part) => part[0].toUpperCase() + part.slice(1))
    .join('');
}

/** Value (non-type) names exported by a barrel index.ts. */
export function barrelExports(indexText) {
  const names = new Set();
  for (const m of indexText.matchAll(/export\s*\{([^}]*)\}\s*from/g)) {
    for (const part of m[1].split(',')) {
      const p = part.trim();
      if (!p || p.startsWith('type ')) continue;
      const alias = p.split(/\s+as\s+/);
      names.add((alias[1] ?? alias[0]).trim());
    }
  }
  for (const m of indexText.matchAll(/export\s+(?:const|function|class)\s+([A-Za-z_$][\w$]*)/g)) names.add(m[1]);
  return names;
}

/**
 * Describes a component folder: its main .tsx (the file whose name matches the folder, e.g.
 * ai-button/AIButton.tsx), all source files and the names its barrel exports.
 */
export function describeComponent(root, kind, slug) {
  const dir = join(root, 'src', kind, slug);
  const files = readdirSync(dir);
  const tsx = files.filter((f) => f.endsWith('.tsx') && !f.endsWith('.test.tsx') && !f.endsWith('.stories.tsx'));
  const compact = slug.replace(/-/g, '');
  const pascal = toPascalCase(slug);
  let main =
    tsx.find((f) => f.replace(/\.tsx$/, '').toLowerCase() === compact) ??
    tsx.find((f) => new RegExp(`export\\s+(?:interface|type)\\s+${pascal}Props\\b`, 'i').test(readText(join(dir, f)))) ??
    tsx.find((f) => /^[A-Z]/.test(f)) ??
    null;
  const indexText = files.includes('index.ts') ? readText(join(dir, 'index.ts')) : '';
  return {
    kind,
    slug,
    dir,
    files,
    tsx,
    mainFile: main,
    name: main ? main.replace(/\.tsx$/, '') : pascal,
    indexText,
    exports: barrelExports(indexText),
  };
}

/**
 * Finds a component by export name, file stem or folder slug across components, layouts and
 * patterns. Exact export/file names win over folder matches (QuantityInput lives in amount-input).
 */
export function locateComponent(root, query) {
  const normalized = String(query).toLowerCase().replace(/[^a-z0-9]/g, '');
  const all = COMPONENT_KINDS.flatMap((kind) => listComponentDirs(root, kind).map((slug) => describeComponent(root, kind, slug)));
  for (const comp of all) {
    const file = comp.tsx.find((f) => f.replace(/\.tsx$/, '').toLowerCase() === normalized);
    if (file) {
      return { ...comp, name: file.replace(/\.tsx$/, ''), tsxPath: join(comp.dir, file) };
    }
  }
  for (const comp of all) {
    if (comp.slug.replace(/-/g, '') === normalized && comp.mainFile) {
      return { ...comp, tsxPath: join(comp.dir, comp.mainFile) };
    }
  }
  return null;
}

/* ------------------------------------------------------------------------------------------ */
/* TypeScript props interfaces                                                                  */
/* ------------------------------------------------------------------------------------------ */

function parseJsDoc(raw) {
  const text = raw
    .replace(/^\/\*\*/, '')
    .replace(/\*\/$/, '')
    .split('\n')
    .map((l) => l.replace(/^\s*\*\s?/, ''))
    .join('\n')
    .trim();
  const tagStart = text.search(/(^|\s)@\w+/);
  const description = (tagStart === -1 ? text : text.slice(0, tagStart)).replace(/\s+/g, ' ').trim();
  const tags = {};
  if (tagStart !== -1) {
    const tagText = text.slice(tagStart);
    for (const m of tagText.matchAll(/@(\w+)([\s\S]*?)(?=\s@\w+|$)/g)) tags[m[1]] = m[2].replace(/\s+/g, ' ').trim();
  }
  return { description, tags };
}

/** Text between the `{` at `open` and its matching `}`. */
function matchBrace(text, open) {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === '{') depth++;
    else if (text[i] === '}' && --depth === 0) return text.slice(open + 1, i);
  }
  return null;
}

/**
 * Extracts the members of `<Name>Props` (or, failing that, the first exported *Props interface).
 * Multi-line member types are supported; members are separated by top-level `;`.
 */
export function parsePropsInterface(source, componentName) {
  const exact = new RegExp(`export\\s+interface\\s+(${componentName}Props)\\b[^{]*\\{`);
  const any = /export\s+interface\s+([A-Z][A-Za-z0-9]*Props)\b[^{]*\{/;
  const match = source.match(exact) ?? source.match(any);
  if (!match) {
    const alias = source.match(new RegExp(`export\\s+type\\s+(${componentName}Props)\\b`));
    return { interfaceName: alias ? alias[1] : null, extendsClause: '', props: [] };
  }
  const openIndex = match.index + match[0].length - 1;
  const body = matchBrace(source, openIndex) ?? '';
  const extendsClause = (match[0].match(/extends\s+([\s\S]*)\{$/)?.[1] ?? '').trim();

  const props = [];
  let depth = 0;
  let current = '';
  let doc = null;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (depth === 0 && body.startsWith('/**', i)) {
      const end = body.indexOf('*/', i + 3);
      doc = body.slice(i, end + 2);
      i = end + 1;
      continue;
    }
    if (body.startsWith('//', i)) {
      const end = body.indexOf('\n', i);
      i = end === -1 ? body.length : end;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      let j = i + 1;
      while (j < body.length && body[j] !== ch) j += body[j] === '\\' ? 2 : 1;
      current += body.slice(i, j + 1);
      i = j;
      continue;
    }
    if ('({[<'.includes(ch)) depth++;
    else if (')}]'.includes(ch)) depth--;
    else if (ch === '>' && body[i - 1] !== '=') depth--;
    if ((ch === ';' || (ch === ',' && depth === 0)) && depth === 0) {
      pushMember(current, doc, props);
      current = '';
      doc = null;
      continue;
    }
    current += ch;
  }
  pushMember(current, doc, props);
  return { interfaceName: match[1], extendsClause, props };
}

function pushMember(text, doc, props) {
  const member = text.trim();
  if (!member) return;
  const m =
    member.match(/^(?:readonly\s+)?(['"]?)([A-Za-z_$][\w$-]*)\1(\?)?\s*:\s*([\s\S]+)$/) ??
    member.match(/^(?:readonly\s+)?()([A-Za-z_$][\w$]*)(\?)?\s*(\([\s\S]*)$/);
  if (!m) return;
  const parsed = doc ? parseJsDoc(doc) : { description: '', tags: {} };
  props.push({
    name: m[2],
    optional: Boolean(m[3]),
    type: m[4].replace(/\s+/g, ' ').trim(),
    description: parsed.description,
    defaultValue: parsed.tags.default ?? null,
    hasJsDoc: Boolean(doc && (parsed.description || Object.keys(parsed.tags).length)),
  });
}

/* ------------------------------------------------------------------------------------------ */
/* Docs registry and src/index.ts                                                               */
/* ------------------------------------------------------------------------------------------ */

export const registryPath = (root) => join(root, 'docs', 'src', 'registry.ts');

/** Category names from `export type Category = 'A' | 'B'` in the registry. */
export function readCategories(root) {
  const path = registryPath(root);
  if (!existsSync(path)) return DEFAULT_CATEGORIES;
  const m = readText(path).match(/export\s+type\s+Category\s*=\s*([^;]+);/);
  if (!m) return DEFAULT_CATEGORIES;
  const names = [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
  return names.length ? names : DEFAULT_CATEGORIES;
}

/** Registry entries: { slug, name, category, components[], examples }. */
export function readRegistry(root) {
  const path = registryPath(root);
  if (!existsSync(path)) return [];
  const text = readText(path);
  const starts = [...text.matchAll(/\bslug:\s*'([^']+)'/g)];
  return starts.map((m, i) => {
    const chunk = text.slice(m.index, i + 1 < starts.length ? starts[i + 1].index : text.length);
    const field = (key) => chunk.match(new RegExp(`\\b${key}:\\s*'([^']*)'`))?.[1] ?? null;
    const components = [...(chunk.match(/\bcomponents:\s*\[([^\]]*)\]/)?.[1] ?? '').matchAll(/'([^']+)'/g)].map((x) => x[1]);
    return { slug: m[1], name: field('name'), category: field('category'), components, examples: field('examples') };
  });
}

/** Comment-headed sections of src/index.ts: { title, line, lastExportLine } (0-based line indexes). */
export function readIndexSections(indexText) {
  const lines = indexText.split('\n');
  const sections = [];
  let current = null;
  lines.forEach((text, i) => {
    const header = text.match(/^\/\/\s*(.+?)\s*$/);
    if (header) {
      current = { title: header[1], line: i, lastExportLine: i };
      sections.push(current);
    } else if (current && /^export\b/.test(text)) {
      current.lastExportLine = i;
    } else if (current && text.trim() === '') {
      current = null;
    }
  });
  return sections;
}

/** Section of src/index.ts that a docs category belongs to ("Patterns" → "Enterprise patterns"). */
export function findIndexSection(sections, category) {
  const want = category.toLowerCase();
  const stem = want.replace(/s$/, '');
  return (
    sections.find((s) => s.title.toLowerCase() === want) ??
    sections.find((s) => s.title.toLowerCase().startsWith(stem)) ??
    sections.find((s) => s.title.toLowerCase().split(/\W+/).includes(want)) ??
    sections.find((s) => s.title.toLowerCase().includes(stem)) ??
    null
  );
}
