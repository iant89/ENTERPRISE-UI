import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createTempRepo, REPO_ROOT, runCli, runJson } from './helpers.mjs';

describe('eui (read-only commands against the repository)', () => {
  it('prints help and version', () => {
    const version = runCli(['--version']);
    assert.equal(version.status, 0);
    assert.match(version.stdout.trim(), /^\d+\.\d+\.\d+$/);
    const help = runCli(['--help']);
    assert.equal(help.status, 0);
    for (const cmd of ['generate', 'validate', 'tokens', 'info', 'completion']) assert.match(help.stdout, new RegExp(cmd));
    assert.equal(runCli(['help', 'tokens']).status, 0);
    assert.equal(runCli(['tokens', 'set', '--help']).status, 0);
  });

  it('suggests corrections for unknown commands and options', () => {
    const cmd = runCli(['tokns']);
    assert.equal(cmd.status, 2);
    assert.match(cmd.stderr, /Did you mean `eui tokens`/);
    const opt = runCli(['tokens', 'set', '--eui-space-1', '8px', '--dryrun']);
    assert.equal(opt.status, 2);
    assert.match(opt.stderr, /--dry-run/);
    const wrongSub = runCli(['tokens', 'list', '--format', 'json']);
    assert.equal(wrongSub.status, 2);
    assert.match(wrongSub.stderr, /not valid for `eui tokens list`/);
  });

  it('accepts global options before the command', () => {
    const res = runJson(['--cwd', REPO_ROOT, 'info', '--no-health']);
    assert.equal(res.status, 0);
    assert.equal(res.data.name, '@enterprise-ui/react');
  });

  it('reports inventory and health with `eui info`', () => {
    const res = runJson(['info']);
    assert.equal(res.status, 0);
    assert.ok(res.data.counts.components > 50);
    assert.equal(res.data.counts.themes, 7);
    assert.ok(res.data.counts.examples >= res.data.counts.exampleGroups);
    assert.equal(typeof res.data.health.validate.errors, 'number');
  });

  it('keeps reduced-motion values out of the root scope and out of exports', () => {
    const get = runJson(['tokens', 'get', '--eui-duration-fast']);
    const root = get.data.matches.filter((m) => m.scope === 'root');
    assert.deepEqual(root.map((m) => m.value), ['100ms']);
    assert.ok(get.data.matches.some((m) => m.scope === 'reduced-motion' && m.value === '0ms'));

    const exported = JSON.parse(runCli(['tokens', 'export', '--format', 'json']).stdout);
    assert.equal(exported['--eui-duration-fast'], '100ms');
  });

  it('matches scripts/contrast.mjs: every theme passes', () => {
    const res = runJson(['tokens', 'contrast']);
    assert.equal(res.status, 0, res.stdout);
    assert.equal(res.data.summary.length, 7);
    assert.equal(res.data.problems.length, 0);
  });

  it('exports DTCG with aliases, and TypeScript, CSS and SCSS', () => {
    const dtcg = runCli(['tokens', 'export', '--format', 'dtcg', '--theme', 'light']);
    assert.equal(dtcg.status, 0);
    const doc = JSON.parse(dtcg.stdout);
    assert.equal(doc.color.primary.$type, 'color');
    assert.match(doc.color.primary.$value.hex, /^#[0-9a-f]{6}$/);
    assert.deepEqual(doc.space['4'].$value, { value: 16, unit: 'px' });
    assert.ok(Object.values(doc.color).some((t) => typeof t.$value === 'string' && /^\{color\./.test(t.$value)));

    const ts = runCli(['tokens', 'export', '--format', 'ts', '--theme', 'dark', '--resolve']);
    assert.match(ts.stdout, /export const euiTokens = \{/);
    assert.doesNotMatch(ts.stdout, /var\(--eui-/);
    assert.match(runCli(['tokens', 'export', '--format', 'css', '--theme', 'dark']).stdout, /\[data-eui-theme='dark'\]/);
    assert.match(runCli(['tokens', 'export', '--format', 'scss', '--theme', 'foundation']).stdout, /^\$eui-space-1: 4px;$/m);
  });

  it('generates valid TSX and VS Code snippets', () => {
    const tsx = runCli(['gen', 'snippet', 'Button']);
    assert.equal(tsx.status, 0);
    assert.match(tsx.stdout, /import \{ Button \} from '@enterprise-ui\/react'/);

    const vscode = JSON.parse(runCli(['gen', 'snippet', 'Button', '--format', 'vscode']).stdout);
    const body = vscode['Enterprise UI: Button'].body.join('\n');
    assert.match(body, /variant="\$\{1:[a-z]+\}"/, 'string props keep their quotes');
    assert.doesNotMatch(body, /=\$\{\d+:/, 'no unquoted tab stops');

    const controlled = runCli(['gen', 'snippet', 'ComboBox', '--variant', 'controlled']);
    assert.match(controlled.stdout, /useState<string \| null>\(null\)/);
    assert.equal(runCli(['gen', 'snippet', 'Avatar', '--variant', 'controlled']).status, 2);
  });

  it('parses the main Props interface even when another one comes first', () => {
    const res = runJson(['gen', 'snippet', 'FormField']);
    assert.equal(res.data.interface, 'FormFieldProps');
  });

  it('prints completion scripts and answers completion queries', () => {
    for (const shell of ['bash', 'zsh', 'fish', 'powershell']) {
      const res = runCli(['completion', shell]);
      assert.equal(res.status, 0);
      assert.match(res.stdout, /__complete/);
    }
    assert.match(runCli(['__complete', 'tokens', 'set', '--theme', '=d']).stdout, /^dark$/m);
    assert.match(runCli(['__complete', 'validate', '=dial']).stdout, /^dialog$/m);
    assert.match(runCli(['__complete', 'tokens', 'get', '=--eui-color-pri']).stdout, /^--eui-color-primary$/m);
  });
});

describe('eui (commands that write, in a temporary copy)', () => {
  let repo;
  before(() => {
    repo = createTempRepo();
  });
  after(() => repo.cleanup());
  const cli = (args) => runCli([...args, '--cwd', repo.dir]);
  const json = (args) => runJson([...args, '--cwd', repo.dir]);
  const read = (p) => readFileSync(join(repo.dir, p), 'utf8');

  it('writes values literally ($1 is not a replacement pattern)', () => {
    const res = cli(['tokens', 'set', '--eui-space-2', '$1']);
    assert.equal(res.status, 0, res.stderr);
    assert.match(read('src/tokens/tokens.css'), /^ {2}--eui-space-2: \$1;$/m);
  });

  it('rejects values that would break the stylesheet', () => {
    const res = cli(['tokens', 'set', '--eui-space-1', '4px; } body {']);
    assert.equal(res.status, 2);
    assert.doesNotMatch(read('src/tokens/tokens.css'), /body \{/);
  });

  it('accepts negative values', () => {
    assert.equal(cli(['tokens', 'set', '--eui-space-3', '-12px']).status, 0);
    assert.match(read('src/tokens/tokens.css'), /--eui-space-3: -12px;/);
  });

  it('edits only the requested scope', () => {
    assert.equal(cli(['tokens', 'set', '--eui-control-height', '1.5rem', '--scope', 'compact']).status, 0);
    const res = json(['tokens', 'get', '--eui-control-height', '--theme', 'foundation']);
    const byScope = Object.fromEntries(res.data.matches.map((m) => [m.scope, m.value]));
    assert.equal(byScope.compact, '1.5rem');
    assert.notEqual(byScope.root, '1.5rem');
  });

  it('blocks contrast regressions, reports them in dry runs, and writes good values', () => {
    const before = read('src/themes/light.css');
    const bad = json(['tokens', 'set', '--eui-color-primary', '#ffee88', '--theme', 'light']);
    assert.equal(bad.status, 1);
    assert.equal(bad.data.blocked, true);
    assert.ok(bad.data.contrast.regressions.length > 0);
    assert.equal(read('src/themes/light.css'), before);

    const dry = json(['tokens', 'set', '--eui-color-primary', '#ffee88', '--theme', 'light', '--dry-run']);
    assert.equal(dry.status, 1, 'a dry run fails when the real run would be blocked');

    const translucent = json(['tokens', 'set', '--eui-color-text', '#32363a10', '--theme', 'light', '--dry-run']);
    assert.equal(translucent.status, 1, 'alpha is composited before measuring');

    const shortHex = json(['tokens', 'set', '--eui-color-primary', '#000', '--theme', 'light', '--dry-run']);
    assert.equal(shortHex.data.contrast.regressions.length, 0, '#rgb is understood');

    const good = json(['tokens', 'set', '--eui-color-primary', '#0057b8', '--theme', 'light']);
    assert.equal(good.status, 0, good.stdout);
    assert.match(read('src/themes/light.css'), /--eui-color-primary: #0057b8;/);
  });

  it('does not block an unrelated edit when a theme already has a failing pair', () => {
    assert.equal(cli(['tokens', 'set', '--eui-color-text-placeholder', '#cccccc', '--theme', 'light', '--force']).status, 0);
    const unrelated = json(['tokens', 'set', '--eui-color-link', '#0a5bb0', '--theme', 'light']);
    assert.equal(unrelated.status, 0, unrelated.stdout);
    assert.equal(unrelated.data.contrast.regressions.length, 0);
    assert.ok(unrelated.data.contrast.existing.length > 0);
  });

  it('adds tokens at the end of the named section, inside the rule block', () => {
    assert.equal(cli(['tokens', 'add', '--eui-radius-xl', '12px', '--section', 'Radii']).status, 0);
    const lines = read('src/tokens/tokens.css').split('\n');
    const i = lines.findIndex((l) => l.includes('--eui-radius-xl'));
    assert.match(lines[i - 1], /--eui-radius-/);
    assert.equal(lines[i], '  --eui-radius-xl: 12px;');

    const missing = cli(['tokens', 'add', '--eui-foo', '1px', '--section', 'Nope']);
    assert.equal(missing.status, 2);
    assert.match(missing.stderr, /Sections: .*Radii/);
  });

  it('adds a token to every theme with --theme all', () => {
    const res = json(['tokens', 'add', '--eui-color-brand-x', '#5d36ff', '--theme', 'all']);
    assert.equal(res.status, 0);
    assert.equal(res.data.files.length, 7);
  });

  it('honours --dry-run for generators', () => {
    const res = json(['gen', 'component', 'DryThing', '--with-example', '--register', '--dry-run']);
    assert.equal(res.status, 0);
    assert.equal(existsSync(join(repo.dir, 'src/components/dry-thing')), false);
    assert.doesNotMatch(read('src/index.ts'), /dry-thing/);
  });

  it('scaffolds, registers and validates a component', () => {
    const res = json(['gen', 'component', 'AIHelper', '--category', 'patterns', '--with-example', '--register', '--localized']);
    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.data.component, 'AIHelper');
    assert.equal(res.data.slug, 'ai-helper');
    assert.equal(res.data.category, 'Patterns');
    assert.ok(existsSync(join(repo.dir, 'src/components/ai-helper/AIHelper.tsx')));
    assert.match(read('src/index.ts'), /export \* from '\.\/components\/ai-helper';/);
    assert.match(read('docs/src/registry.ts'), /slug: 'ai-helper', name: 'AIHelper', category: 'Patterns'/);

    const val = json(['validate', 'ai-helper']);
    assert.equal(val.status, 0, val.stdout);
    assert.equal(val.data.errors, 0);
    assert.equal(val.data.warnings, 0);

    assert.equal(cli(['gen', 'component', 'AIHelper']).status, 2, 'refuses to overwrite');
    assert.equal(cli(['gen', 'component', '3DViewer']).status, 2, 'rejects invalid names');
    assert.equal(cli(['gen', 'component', 'Thing', '--category', 'Nope']).status, 2, 'rejects unknown categories');
  });

  it('detects convention violations and fixes the mechanical ones', () => {
    const cssPath = join(repo.dir, 'src/components/button/Button.module.css');
    writeFileSync(
      cssPath,
      `${readFileSync(cssPath, 'utf8')}
.bad { color: #ff00aa; background: var(--eui-nonexistent-token); padding-left: 4px; }
.ok { color: var(--eui-x, #ff00aa); } /* eui-ignore css/unknown-token */
`,
    );
    const val = json(['validate', 'button']);
    assert.equal(val.status, 1);
    const rules = val.data.components[0].issues.map((i) => i.rule);
    for (const r of ['css/hardcoded-color', 'css/unknown-token', 'css/rtl-logical-props']) assert.ok(rules.includes(r), r);
    assert.equal(rules.filter((r) => r === 'css/hardcoded-color').length, 1, 'var() fallbacks are not flagged');

    const fix = json(['validate', 'button', '--fix']);
    assert.ok(fix.data.fixes.some((f) => f.rule === 'css/rtl-logical-props'));
    assert.match(readFileSync(cssPath, 'utf8'), /padding-inline-start: 4px;/);
  });

  it('uses the registry examples folder and exact root-export matches', () => {
    const val = json(['validate', 'form-error-summary', 'message-popover']);
    const rules = val.data.components.flatMap((c) => c.issues.map((i) => i.rule));
    assert.ok(!rules.includes('docs/example-exists'), 'examples come from the registry examples field');

    writeFileSync(join(repo.dir, 'src/index.ts'), read('src/index.ts').replace("export * from './components/button';\n", ''));
    const rootExport = json(['validate', 'button', '--rule', 'layout/root-export']);
    assert.equal(rootExport.data.warnings, 1, 'button-badge does not count as exporting button');
  });

  it('applies eui.config.json rule settings', () => {
    writeFileSync(join(repo.dir, 'eui.config.json'), JSON.stringify({ validate: { rules: { 'css/hardcoded-color': 'off' } } }));
    const val = json(['validate', 'button', '--rule', 'css/hardcoded-color']);
    assert.equal(val.data.errors, 0);
  });
});
