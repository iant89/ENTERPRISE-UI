import { useState } from 'react';
import { Terminal, type TerminalCommandContext } from '@enterprise-ui/react';

export const title = 'Command console';
export const description = 'The application runs each command; try `ls`, `cd src`, `deploy`, `cat missing` or Tab after `cat p`. Ctrl+C cancels, ↑/↓ recall history and `clear` or Ctrl+L clears.';

const files: Record<string, string[]> = { '~': ['package.json', 'package-lock.json', 'src/', 'README.md'], '~/src': ['index.ts', 'App.tsx'] };
const wait = (ms: number, signal: AbortSignal) => new Promise<void>((resolve, reject) => {
  const t = setTimeout(resolve, ms);
  signal.addEventListener('abort', () => { clearTimeout(t); reject(signal.reason); }, { once: true });
});

export default function TerminalBasic() {
  const [cwd, setCwd] = useState('~');

  const run = async (command: string, { write, signal }: TerminalCommandContext) => {
    const [name, ...args] = command.split(/\s+/);
    switch (name) {
      case 'ls': return (files[cwd] ?? []).map((f) => (f.endsWith('/') ? `\x1b[1;34m${f}\x1b[0m` : f)).join('  ');
      case 'pwd': return cwd;
      case 'cd': {
        const target = args[0] === '..' || !args[0] ? '~' : `${cwd}/${args[0].replace(/\/$/, '')}`;
        if (!files[target]) return { output: `cd: ${args[0]}: No such file or directory`, exitCode: 1 };
        setCwd(target);
        return;
      }
      case 'cat': return { output: `cat: ${args[0] ?? ''}: No such file or directory`, exitCode: 1 };
      case 'deploy':
        for (const step of ['Building image', 'Pushing layers', 'Starting container', 'Health check']) {
          write(`\x1b[36m▸\x1b[0m ${step}…\n`);
          await wait(600, signal);
        }
        return '\x1b[32m✔ Deployed\x1b[0m to https://orders.example.com';
      default: return { output: `${name}: command not found`, exitCode: 127 };
    }
  };

  return (
    <Terminal
      title="orders-api"
      prompt={`${cwd} $`}
      onCommand={run}
      onComplete={(line) => {
        const word = line.split(/\s+/).pop() ?? '';
        return (files[cwd] ?? []).filter((f) => f.startsWith(word));
      }}
      defaultEntries={[{ id: 'motd', output: 'Connected to \x1b[1morders-api-7f9c\x1b[0m. Commands are recorded in the audit log.' }]}
      downloadFileName="orders-api-console.log"
      height={280}
    />
  );
}
