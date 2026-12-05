/**
 * Generates components with every generator option, then runs the repository's own TypeScript,
 * ESLint and Vitest over them in an isolated copy. Skipped when dependencies are not installed.
 */

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createTempRepo, REPO_ROOT, runJson } from './helpers.mjs';

const nodeModules = join(REPO_ROOT, 'node_modules');
const hasDeps = existsSync(join(nodeModules, '.bin', 'tsc')) && existsSync(join(nodeModules, '.bin', 'vitest'));

const VARIANTS = [
  ['StatusBanner', ['--category', 'Feedback', '--controllable', '--localized', '--with-example', '--register']],
  ['QtyField', ['--element', 'input', '--controllable', '--localized', '--category', 'Forms', '--with-example', '--register']],
  ['PlainBox', ['--register']],
  ['AIHelper', ['--element', 'button', '--controllable', '--localized', '--category', 'Buttons', '--with-example', '--register']],
  ['NavThing', ['--element', 'nav', '--localized', '--category', 'Navigation']],
  ['PillLabel', ['--element', 'span', '--controllable']],
  ['RegionBox', ['--element', 'section', '--localized', '--controllable', '--category', 'Layout']],
];

describe('generated components pass typecheck, lint and tests', { skip: hasDeps ? false : 'run npm ci in the repository first' }, () => {
  let repo;
  const slugs = [];
  const exampleDirs = [];

  before(() => {
    repo = createTempRepo(['tsconfig.json', 'vite.config.ts', 'eslint.config.js', 'scripts/css-modules.ts', 'tests/setup.ts', 'tests/utils.tsx', 'tests/unit/examples.test.tsx', 'vendor']);
    symlinkSync(nodeModules, join(repo.dir, 'node_modules'), 'junction');
    for (const [name, args] of VARIANTS) {
      const res = runJson(['gen', 'component', name, ...args, '--cwd', repo.dir]);
      assert.equal(res.status, 0, res.stderr);
      slugs.push(`src/components/${res.data.slug}`);
      if (args.includes('--with-example')) exampleDirs.push(`examples/${res.data.slug}`);
    }
    const ex = runJson(['gen', 'example', 'qty-field', '--title', "It's a \\ test", '--name', 'quotes', '--cwd', repo.dir]);
    assert.equal(ex.status, 0, ex.stderr);
    writeFileSync(
      join(repo.dir, 'tsconfig.cli-test.json'),
      JSON.stringify({ extends: './tsconfig.json', include: [...slugs, ...exampleDirs, 'tests/utils.tsx', 'tests/setup.ts'] }),
    );
  });
  after(() => repo?.cleanup());

  const run = (bin, args) => {
    try {
      execFileSync(join(nodeModules, '.bin', bin), args, { cwd: repo.dir, encoding: 'utf8', stdio: 'pipe', env: { ...process.env, CI: '1' } });
      return { ok: true, output: '' };
    } catch (error) {
      return { ok: false, output: `${error.stdout ?? ''}${error.stderr ?? ''}` };
    }
  };

  it('typechecks', { timeout: 300_000 }, () => {
    const res = run('tsc', ['-p', 'tsconfig.cli-test.json', '--noEmit']);
    assert.ok(res.ok, res.output);
  });

  it('lints', { timeout: 300_000 }, () => {
    const res = run('eslint', [...slugs, ...exampleDirs]);
    assert.ok(res.ok, res.output);
  });

  it('passes its own tests, including axe', { timeout: 300_000 }, () => {
    const res = run('vitest', ['run', ...slugs]);
    assert.ok(res.ok, res.output);
  });

  it('renders its examples without accessibility violations', { timeout: 300_000 }, () => {
    const res = run('vitest', ['run', 'tests/unit/examples.test.tsx', '-t', 'status-banner|qty-field|ai-helper']);
    assert.ok(res.ok, res.output);
  });
});
