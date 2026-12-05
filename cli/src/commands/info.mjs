/**
 * `eui info`
 * Repository inventory (components, layouts, patterns, examples, themes, tokens) and health
 * (convention checks and WCAG contrast).
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { EXIT, parseArgs, renderHelp } from '../utils/args.mjs';
import { evaluateThemes, loadContrastPairs } from '../utils/contrast.mjs';
import { discoverThemes, findRepoRoot, foundationPath, listComponentDirs, readRegistry, readTokens, themePath } from '../utils/repo.mjs';
import { c, formatDuration, heading, keyValues, out, plural, sym } from '../utils/ui.mjs';
import { validateRepository } from './validate.mjs';

export const OPTIONS = {
  'no-health': { type: 'boolean', description: 'Skip the convention and contrast checks' },
};

export async function runInfo(argv) {
  const { flags } = parseArgs(argv, OPTIONS, 'eui info');
  if (flags.help) {
    out(
      renderHelp({
        title: 'eui info',
        summary: 'Repository inventory and health',
        usage: ['eui info [--no-health] [--json]'],
        options: OPTIONS,
        examples: ['eui info', 'eui info --json --no-health'],
      }),
    );
    return EXIT.OK;
  }

  const started = performance.now();
  const root = findRepoRoot(flags.cwd);
  const pkg = existsSync(join(root, 'package.json')) ? JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) : {};
  const examplesDir = join(root, 'examples');
  const exampleGroups = existsSync(examplesDir)
    ? readdirSync(examplesDir).filter((d) => d !== 'apps' && statSync(join(examplesDir, d)).isDirectory())
    : [];
  const exampleFiles = exampleGroups.reduce((n, d) => n + readdirSync(join(examplesDir, d)).filter((f) => f.endsWith('.tsx')).length, 0);
  const themes = discoverThemes(root);
  const foundation = readTokens(foundationPath(root));
  const themeTokens = Object.fromEntries(themes.map((t) => [t, readTokens(themePath(root, t)).length]));

  const data = {
    name: pkg.name ?? 'unknown',
    version: pkg.version ?? '0.0.0',
    root,
    counts: {
      components: listComponentDirs(root, 'components').length,
      layouts: listComponentDirs(root, 'layouts').length,
      patterns: listComponentDirs(root, 'patterns').length,
      registryEntries: readRegistry(root).length,
      exampleGroups: exampleGroups.length,
      examples: exampleFiles,
      themes: themes.length,
      foundationTokens: foundation.filter((d) => d.scope === 'root').length,
      themeTokens,
    },
    themes,
  };

  if (!flags['no-health']) {
    const { results } = validateRepository(root);
    const issues = results.flatMap((r) => r.issues);
    const pairs = await loadContrastPairs(root);
    const contrast = evaluateThemes(root, pairs, { themes });
    const failing = contrast.flatMap((t) => t.results.filter((r) => r.status !== 'pass').map((r) => ({ theme: t.theme, ...r })));
    data.health = {
      validate: {
        components: results.length,
        clean: results.filter((r) => r.issues.length === 0).length,
        errors: issues.filter((i) => i.severity === 'error').length,
        warnings: issues.filter((i) => i.severity === 'warning').length,
      },
      contrast: { pairs: pairs.length * themes.length, failing: failing.length },
    };
  }

  if (flags.json) {
    out(JSON.stringify(data, null, 2));
    return EXIT.OK;
  }

  heading(`${data.name} ${c.dim(`v${data.version}`)}`, [root]);
  const n = data.counts;
  out(c.bold('Inventory'));
  out(
    keyValues([
      ['Components', `${n.components} ${c.dim('src/components')}`],
      ['Layouts', `${n.layouts} ${c.dim('src/layouts')}`],
      ['Patterns', `${n.patterns} ${c.dim('src/patterns')}`],
      ['Docs registry', `${plural(n.registryEntries, 'page')} ${c.dim('docs/src/registry.ts')}`],
      ['Examples', `${n.examples} in ${plural(n.exampleGroups, 'folder')} ${c.dim('examples/')}`],
      ['Foundation tokens', `${n.foundationTokens} ${c.dim('src/tokens/tokens.css')}`],
      ['Themes', `${n.themes} ${c.dim(themes.join(', '))}`],
    ]),
  );
  out();

  if (data.health) {
    const v = data.health.validate;
    const k = data.health.contrast;
    const mark = (ok, warn) => (ok ? c.green(sym.ok) : warn ? c.yellow(sym.warn) : c.red(sym.fail));
    out(c.bold('Health'));
    out(
      keyValues([
        [
          'Conventions',
          `${mark(v.errors === 0 && v.warnings === 0, v.errors === 0)} ${v.clean} of ${v.components} components clean${
            v.errors || v.warnings ? c.dim(`  (${plural(v.errors, 'error')}, ${plural(v.warnings, 'warning')}: eui validate)`) : ''
          }`,
        ],
        [
          'WCAG contrast',
          `${mark(k.failing === 0)} ${k.failing === 0 ? `all ${k.pairs} pairs pass` : `${k.failing} of ${k.pairs} pairs fail${c.dim('  (eui tokens contrast)')}`}`,
        ],
      ]),
    );
    out();
  }
  out(c.dim(`  ${formatDuration(performance.now() - started)}`));
  out();
  return EXIT.OK;
}
