import { useEffect, useState } from 'react';
import { Button, Terminal, type TerminalEntry } from '@enterprise-ui/react';

export const title = 'Read-only output';
export const description = 'Without `onCommand` the terminal shows output only, here a build log the application appends to. Progress lines rewritten with `\\r` are shown as they would be in a terminal, and `appearance="dark"` keeps it dark in light themes.';

const lines = [
  '\x1b[2m#1\x1b[0m [internal] load build definition from Dockerfile',
  '\x1b[2m#2\x1b[0m FROM node:22-alpine',
  '\x1b[2m#3\x1b[0m RUN npm ci\nDownloading 12%\rDownloading 64%\rDownloading 100%',
  '\x1b[33mwarn\x1b[0m deprecated inflight@1.0.6',
  '\x1b[2m#4\x1b[0m RUN npm run build',
  '\x1b[32m✔ Build finished in 41.2s\x1b[0m',
];

export default function TerminalLog() {
  const [entries, setEntries] = useState<TerminalEntry[]>([]);
  const [running, setRunning] = useState(false);

  useEffect(() => {
    if (!running) return;
    let i = 0;
    const timer = setInterval(() => {
      const line = lines[i];
      setEntries((cur) => cur.concat({ id: `l${Date.now()}-${i}`, output: line }));
      i += 1;
      if (i >= lines.length) { clearInterval(timer); setRunning(false); }
    }, 500);
    return () => clearInterval(timer);
  }, [running]);

  return (
    <Terminal
      title="Build #128"
      appearance="dark"
      entries={entries}
      onEntriesChange={setEntries}
      emptyMessage="No output yet."
      downloadFileName="build-128.log"
      height={220}
      actions={<Button size="sm" disabled={running} onClick={() => { setEntries([]); setRunning(true); }}>Run build</Button>}
    />
  );
}
