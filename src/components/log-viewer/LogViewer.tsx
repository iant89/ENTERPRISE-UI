import { forwardRef, useId, useLayoutEffect, useMemo, useRef, useState, type HTMLAttributes, type ReactNode } from 'react';
import { cx } from '../../utilities/cx';
import { useControllableState } from '../../hooks/useControllableState';
import { Button } from '../button';
import { Checkbox } from '../checkbox';
import { CopyButton } from '../copy-button';
import { SearchField } from '../search-field';
import { Spinner } from '../spinner';
import styles from './LogViewer.module.css';

export type LogLineTone = 'error' | 'warning';

export interface LogViewerLabels {
  /** Accessible name of the log region. */
  log: string;
  search: string;
  searchPlaceholder: string;
  pause: string;
  /** Label of the resume button; receives the number of lines that arrived while paused. */
  resume: (pending: number) => string;
  autoScroll: string;
  copy: string;
  loading: string;
  empty: string;
  noMatches: string;
  /** Summary under the log. */
  summary: (shown: number, total: number, searching: boolean) => string;
  paused: string;
  /** Note shown when only the newest lines are rendered. */
  truncated: (hidden: number) => string;
}

const defaultLabels: LogViewerLabels = {
  log: 'Log output',
  search: 'Search log',
  searchPlaceholder: 'Search logâ€¦',
  pause: 'Pause',
  resume: (n) => (n > 0 ? `Resume (${n} new)` : 'Resume'),
  autoScroll: 'Auto-scroll',
  copy: 'Copy lines',
  loading: 'Reading logâ€¦',
  empty: 'No log entries.',
  noMatches: 'No lines match your search.',
  summary: (shown, total, searching) => (searching ? `${shown} of ${total} lines match` : `${total} lines`),
  paused: 'paused',
  truncated: (n) => `${n} older lines are not shown.`,
};

/** Default tone detection: error / fatal / panic words and warnings. */
export function detectLogTone(line: string): LogLineTone | undefined {
  if (/\b(error|err|fail(ed|ure)?|fatal|panic|critical|crit)\b/i.test(line)) return 'error';
  if (/\bwarn(ing)?\b/i.test(line)) return 'warning';
  return undefined;
}

export interface LogViewerProps extends Omit<HTMLAttributes<HTMLDivElement>, 'children' | 'onChange' | 'defaultValue'> {
  /** The log lines, oldest first. Append to it to stream. */
  lines: string[];
  /** Whether the lines are being loaded. Shown until the first lines arrive. @default false */
  loading?: boolean;
  /** Whether the toolbar (search, pause, auto-scroll, copy) is shown. @default true */
  toolbar?: boolean;
  /** Extra controls placed at the start of the toolbar, e.g. a line-count Select or a "Live" switch. Each direct child is sized to its content; give form controls a width. */
  toolbarStart?: ReactNode;
  /** Whether the view is frozen while lines keep arriving. Providing it makes the state controlled. */
  paused?: boolean;
  /** Whether it is paused initially when the state is uncontrolled. @default false */
  defaultPaused?: boolean;
  /** Called with the new state when the user pauses or resumes. */
  onPausedChange?: (paused: boolean) => void;
  /** Whether the view stays scrolled to the newest line. Providing it makes the state controlled. */
  autoScroll?: boolean;
  /** Whether it auto-scrolls initially when the state is uncontrolled. @default true */
  defaultAutoScroll?: boolean;
  /** Called with the new state when the user toggles auto-scroll, or scrolls away from the newest line. */
  onAutoScrollChange?: (autoScroll: boolean) => void;
  /** Search text. Only matching lines are shown and the match is highlighted. Providing it makes the state controlled. */
  search?: string;
  /** Search text initially when the state is uncontrolled. @default '' */
  defaultSearch?: string;
  /** Called with the new search text when the user types or clears the field. */
  onSearchChange?: (search: string) => void;
  /** Tints a line. Defaults to {@link detectLogTone}; return `undefined` for no tint. */
  getLineTone?: (line: string, index: number) => LogLineTone | undefined;
  /** The most lines rendered; older ones are dropped from the view (not from `lines`). @default 5000 */
  maxRenderedLines?: number;
  /** Height of the log area. @default '28rem' */
  height?: string | number;
  /** Replaces the empty message. */
  emptyState?: ReactNode;
  /** Overrides the visible and accessible text. */
  labels?: Partial<LogViewerLabels>;
}

interface Row { text: string; index: number }

/**
 * A streaming log view: monospace lines with error and warning tints, search with
 * highlighting, pause/resume that buffers new lines, auto-scroll, and copy. Fetching,
 * streaming, authorization and secret masking stay with the application.
 */
export const LogViewer = forwardRef<HTMLDivElement, LogViewerProps>(function LogViewer(
  {
    lines, loading = false, toolbar = true, toolbarStart, paused: pausedProp, defaultPaused = false, onPausedChange,
    autoScroll: autoScrollProp, defaultAutoScroll = true, onAutoScrollChange, search: searchProp, defaultSearch = '', onSearchChange,
    getLineTone = detectLogTone, maxRenderedLines = 5000, height = '28rem', emptyState, labels, className, style, ...rest
  },
  ref,
) {
  const text = { ...defaultLabels, ...labels };
  const [paused, setPaused] = useControllableState(pausedProp, defaultPaused, onPausedChange);
  const [autoScroll, setAutoScroll] = useControllableState(autoScrollProp, defaultAutoScroll, onAutoScrollChange);
  const [search, setSearch] = useControllableState(searchProp, defaultSearch, onSearchChange);
  const logId = useId();
  const viewport = useRef<HTMLDivElement>(null);

  // While paused the view keeps showing the lines that existed when it was paused.
  const [frozen, setFrozen] = useState<string[] | null>(null);
  if (paused && frozen === null) setFrozen(lines);
  if (!paused && frozen !== null) setFrozen(null);
  const source = paused && frozen ? frozen : lines;
  const pending = paused && frozen ? Math.max(0, lines.length - frozen.length) : 0;

  const q = search.trim().toLowerCase();
  const rows = useMemo<Row[]>(() => {
    const all: Row[] = [];
    source.forEach((t, index) => { if (!q || t.toLowerCase().includes(q)) all.push({ text: t, index }); });
    return all;
  }, [source, q]);
  const hidden = Math.max(0, rows.length - maxRenderedLines);
  const visible = hidden ? rows.slice(hidden) : rows;

  useLayoutEffect(() => {
    const el = viewport.current;
    if (el && autoScroll && !paused) el.scrollTop = el.scrollHeight;
  }, [visible, autoScroll, paused]);

  // A manual scroll away from the bottom turns auto-scroll off, as in most log tools.
  const onScroll = () => {
    const el = viewport.current;
    if (!el || paused) return;
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
    if (!atBottom && autoScroll) setAutoScroll(false);
  };

  const copyText = visible.map((r) => r.text).join('\n');
  const showEmpty = visible.length === 0 && !loading;

  return (
    <div {...rest} ref={ref} className={cx(styles.root, className)} style={style}>
      {toolbar && (
        <div className={styles.toolbar}>
          {toolbarStart}
          <SearchField className={styles.search} aria-label={text.search} placeholder={text.searchPlaceholder} value={search} onChange={setSearch} size="sm" />
          <Button size="sm" variant="secondary" icon={paused ? 'play' : 'pause'} aria-pressed={paused} onClick={() => setPaused(!paused)}>
            {paused ? text.resume(pending) : text.pause}
          </Button>
          <Checkbox label={text.autoScroll} checked={autoScroll} onChange={(c) => setAutoScroll(c)} />
          <CopyButton size="sm" variant="tertiary" label={text.copy} value={copyText} />
        </div>
      )}
      {loading && <div className={styles.loading}><Spinner size="sm" /> {text.loading}</div>}
      <div
        ref={viewport}
        id={logId}
        role="log"
        aria-label={text.log}
        aria-live="off"
        aria-busy={loading || undefined}
        tabIndex={0}
        className={styles.viewport}
        style={{ blockSize: height }}
        onScroll={onScroll}
      >
        {hidden > 0 && <div className={styles.note}>{text.truncated(hidden)}</div>}
        {visible.map((r) => {
          const tone = getLineTone(r.text, r.index);
          return <div key={r.index} className={cx(styles.line, tone && styles[tone])}>{highlight(r.text, q)}</div>;
        })}
        {showEmpty && <div className={styles.empty}>{emptyState ?? (q ? text.noMatches : text.empty)}</div>}
      </div>
      <div className={styles.footer} role="status">
        {text.summary(rows.length, source.length, q.length > 0)}
        {paused ? ` Â· ${text.paused}` : ''}
      </div>
    </div>
  );
});

function highlight(line: string, q: string): ReactNode {
  if (!q) return line;
  const lower = line.toLowerCase();
  const parts: ReactNode[] = [];
  let from = 0;
  for (let i = lower.indexOf(q); i !== -1; i = lower.indexOf(q, from)) {
    if (i > from) parts.push(line.slice(from, i));
    parts.push(<mark key={i} className={styles.mark}>{line.slice(i, i + q.length)}</mark>);
    from = i + q.length;
  }
  parts.push(line.slice(from));
  return parts;
}
