#!/usr/bin/env node
/**
 * @enterprise-ui/cli (`eui`): developer CLI for the ENTERPRISE-UI repository.
 * Command modules are loaded on demand to keep start-up fast.
 */

import { readFileSync } from 'node:fs';
import process from 'node:process';
import { CliError, EXIT, renderHelp, suggest } from '../src/utils/args.mjs';
import { c, out, printError, setColorMode } from '../src/utils/ui.mjs';

const VERSION = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

const COMMANDS = {
  generate: { aliases: ['gen', 'g'], summary: 'Scaffold components, usage snippets and doc examples', load: () => import('../src/commands/generate.mjs').then((m) => m.runGenerate) },
  validate: { aliases: ['check'], summary: 'Check components against docs/component-conventions.md', load: () => import('../src/commands/validate.mjs').then((m) => m.runValidate) },
  tokens: { aliases: ['token', 't'], summary: 'List, change, export and contrast-check --eui-* tokens', load: () => import('../src/commands/tokens.mjs').then((m) => m.runTokens) },
  info: { aliases: [], summary: 'Repository inventory and health', load: () => import('../src/commands/info.mjs').then((m) => m.runInfo) },
  completion: { aliases: ['completions'], summary: 'Shell completion for bash, zsh, fish and PowerShell', load: () => import('../src/commands/completion.mjs').then((m) => m.runCompletion) },
};

const HIDDEN = {
  __complete: () => import('../src/commands/completion.mjs').then((m) => m.runCompleteQuery),
};

function rootHelp() {
  return renderHelp({
    title: `eui ${c.dim(`v${VERSION}`)}`,
    summary: `Developer CLI for ${c.cyan('@enterprise-ui/react')}`,
    usage: ['eui <command> [subcommand] [options]'],
    sections: [
      {
        title: 'Commands',
        rows: Object.entries(COMMANDS).map(([name, cmd]) => [
          `${name}${cmd.aliases.length ? c.dim(` (${cmd.aliases.join(', ')})`) : ''}`,
          cmd.summary,
        ]),
      },
    ],
    examples: [
      'eui gen component StatusBanner --category Feedback --with-example --register',
      'eui validate button dialog --strict',
      'eui tokens set --eui-color-primary "#0057b8" --theme light --dry-run',
      'eui tokens contrast',
    ],
    notes: [
      'Run `eui <command> --help` for details. Exit codes: 0 success, 1 check failed, 2 usage error.',
      `Also: -v, --version prints ${VERSION}.`,
    ],
  });
}

function resolveCommand(name) {
  return Object.entries(COMMANDS).find(([key, cmd]) => key === name || cmd.aliases.includes(name));
}

async function main(argv) {
  if (argv.includes('--no-color')) setColorMode(false);
  else if (argv.includes('--color')) setColorMode(true);

  // Exit quietly when output is piped into a command that stops reading (e.g. `| head`).
  process.stdout.on('error', (error) => {
    if (error.code === 'EPIPE') process.exit(EXIT.OK);
    throw error;
  });

  // Global options may come before the command (`eui --cwd ../repo tokens list`): move them after it.
  const leading = [];
  let index = 0;
  while (index < argv.length) {
    const arg = argv[index];
    if (arg === '--cwd' && argv[index + 1] !== undefined) {
      leading.push(arg, argv[index + 1]);
      index += 2;
    } else if (/^--cwd=/.test(arg) || ['--json', '--no-color', '--color'].includes(arg)) {
      leading.push(arg);
      index += 1;
    } else break;
  }
  const [first, ...remaining] = argv.slice(index);
  const rest = [...remaining, ...leading];
  if (!first || first === '-h' || first === '--help') {
    out(rootHelp());
    return EXIT.OK;
  }
  if (first === '-v' || first === '--version') {
    out(VERSION);
    return EXIT.OK;
  }
  if (first === 'help') {
    if (!rest[0]) {
      out(rootHelp());
      return EXIT.OK;
    }
    return main([rest[0], '--help', ...rest.slice(1)]);
  }
  if (HIDDEN[first]) return (await HIDDEN[first]())(rest);

  const entry = resolveCommand(first);
  if (!entry) {
    const guess = suggest(first, Object.keys(COMMANDS));
    throw new CliError(`Unknown command "${first}".`, {
      hint: guess ? `Did you mean \`eui ${guess}\`?` : 'Run `eui --help` to see the available commands.',
    });
  }
  const run = await entry[1].load();
  return run(rest);
}

try {
  process.exitCode = (await main(process.argv.slice(2))) ?? EXIT.OK;
} catch (error) {
  if (error instanceof CliError) {
    printError(error.message, error.hint);
    process.exitCode = error.exitCode;
  } else {
    printError(error instanceof Error ? error.message : String(error), process.env.DEBUG ? error?.stack : 'Set DEBUG=1 for a stack trace.');
    process.exitCode = EXIT.FAIL;
  }
}
