import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
export const CLI_BIN = resolve(here, '../bin/eui.mjs');

/** The repository the CLI ships in (cli/ lives at its root), or EUI_TEST_REPO. */
export const REPO_ROOT = (() => {
  const fromEnv = process.env.EUI_TEST_REPO;
  if (fromEnv) return resolve(fromEnv);
  let dir = resolve(here, '..');
  while (dir !== dirname(dir)) {
    if (existsSync(join(dir, 'src', 'tokens', 'tokens.css'))) return dir;
    dir = dirname(dir);
  }
  throw new Error('Could not find the ENTERPRISE-UI repository; set EUI_TEST_REPO.');
})();

/** Runs the CLI and returns { status, stdout, stderr }. Never throws on a non-zero exit. */
export function runCli(args, { cwd = REPO_ROOT, env = {} } = {}) {
  try {
    const stdout = execFileSync(process.execPath, [CLI_BIN, ...args], {
      cwd,
      encoding: 'utf8',
      env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '', ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { status: 0, stdout, stderr: '' };
  } catch (error) {
    return { status: error.status ?? 1, stdout: error.stdout?.toString() ?? '', stderr: error.stderr?.toString() ?? '' };
  }
}

export const runJson = (args, options) => {
  const result = runCli([...args, '--json'], options);
  let data = null;
  try {
    data = JSON.parse(result.stdout);
  } catch {
    // Leave data null; the test asserts on it.
  }
  return { ...result, data };
};

/**
 * Copies the parts of the repository the CLI reads into a temporary directory, so tests can
 * write freely. `extra` lists additional repository-relative paths to copy.
 */
export function createTempRepo(extra = []) {
  const dir = mkdtempSync(join(tmpdir(), 'eui-cli-test-'));
  const paths = [
    'package.json',
    'src',
    'docs/src/registry.ts',
    'scripts/contrast-pairs.mjs',
    'examples/button',
    'examples/form-validation',
    ...extra,
  ];
  for (const p of paths) {
    const from = join(REPO_ROOT, p);
    if (existsSync(from)) cpSync(from, join(dir, p), { recursive: true });
  }
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}
