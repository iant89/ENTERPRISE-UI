import { useEffect, useState } from 'react';
import { LogViewer } from '@enterprise-ui/react';

export const title = 'Live service log';
export const description = 'Lines are appended every second. Search filters and highlights, Pause freezes the view while new lines are counted, and scrolling up turns auto-scroll off.';

const sample = (i: number) => {
  const ts = new Date(Date.now() + i * 1000).toISOString();
  if (i % 9 === 0) return `${ts} api[412]: ERROR upstream timed out after 30s`;
  if (i % 5 === 0) return `${ts} api[412]: WARN slow query (312 ms)`;
  return `${ts} api[412]: request ok id=${1000 + i}`;
};

export default function LogViewerBasic() {
  const [lines, setLines] = useState(() => Array.from({ length: 30 }, (_, i) => sample(i - 30)));
  useEffect(() => {
    let n = 0;
    const t = setInterval(() => setLines((l) => [...l, sample(n++)]), 1000);
    return () => clearInterval(t);
  }, []);
  return <LogViewer lines={lines} height="18rem" />;
}
