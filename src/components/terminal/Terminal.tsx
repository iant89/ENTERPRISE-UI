import {
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type HTMLAttributes,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { cx } from '../../utilities/cx';
import { useControllableState } from '../../hooks/useControllableState';
import { useAnnouncer, useTheme } from '../../themes/ThemeProvider';
import { THEMES } from '../../themes/ThemeContext';
import { Button } from '../button';
import { IconButton } from '../icon-button';
import { CopyButton } from '../copy-button';
import { Spinner } from '../spinner';
import { parseAnsi, stripAnsi, xtermColor, type AnsiColor, type AnsiSegment, type AnsiStyle } from './ansi';
import styles from './Terminal.module.css';

export type TerminalEntryStatus = 'running' | 'done' | 'cancelled';
export type TerminalTone = 'default' | 'error' | 'warning' | 'success' | 'info';

/** One block in the terminal: a command with its output, or output on its own (a banner, a pushed log line). */
export interface TerminalEntry {
  /** Stable identifier. */
  id: string;
  /** The command that was run. Omit it for output that was not produced by a command. */
  command?: string;
  /** The prompt shown before the command when it was run. */
  prompt?: string;
  /** Output text. ANSI color and style sequences are rendered. */
  output: string;
  /** Whether the command is still running. @default 'done' */
  status?: TerminalEntryStatus;
  /** Exit code. A non-zero code is shown below the output. */
  exitCode?: number | null;
  /** A short note below the output, e.g. "Output truncated". */
  note?: string;
  /** Tints the whole output, e.g. `error` when the command could not be run. ANSI colors still apply. @default 'default' */
  tone?: TerminalTone;
  /** Set when earlier output was dropped because the entry exceeded `maxOutputLength`. */
  truncated?: boolean;
}

/** What `onCommand` receives besides the command text. */
export interface TerminalCommandContext {
  /** Appends text (ANSI allowed) to this command's output while it runs. Ignored after it finished or was cancelled. */
  write: (chunk: string) => void;
  /** Aborted when the user cancels with Ctrl+C or the Cancel button, or the terminal unmounts. */
  signal: AbortSignal;
  /** The entry that holds this command's output. */
  entryId: string;
}

/** What `onCommand` may return when the command finishes. */
export interface TerminalCommandResult {
  /** Output appended after anything written through `write`. */
  output?: string;
  /** The exit code. */
  exitCode?: number | null;
  /** A short note shown below the output. */
  note?: string;
  /** Tints the output. */
  tone?: TerminalTone;
}

export type TerminalCommandReturn = void | string | TerminalCommandResult;

export interface TerminalLabels {
  /** Accessible name of the command field. */
  input: string;
  /** Accessible name of the output log. */
  output: string;
  /** Shown in the toolbar while a command runs. */
  running: string;
  /** Placeholder of the command field while a command runs. */
  runningPlaceholder: string;
  cancel: string;
  /** Note on a cancelled command. */
  cancelled: string;
  copy: string;
  download: string;
  clear: string;
  jumpToLatest: string;
  /** Note below the output of a command that exited with a non-zero code. */
  exitCode: (code: number) => string;
  /** Note on an entry whose earlier output was dropped. */
  truncated: string;
  /** Output used when `onCommand` throws an error without a message. */
  failed: string;
  /** Screen-reader announcement when a command finishes. */
  finished: (command: string, exitCode: number | null | undefined) => string;
  /** Screen-reader announcement when Tab finds no completion. */
  noCompletions: string;
}

const defaultLabels: TerminalLabels = {
  input: 'Command',
  output: 'Terminal output',
  running: 'Running…',
  runningPlaceholder: 'Running… Press Ctrl+C to cancel.',
  cancel: 'Cancel',
  cancelled: 'Cancelled',
  copy: 'Copy output',
  download: 'Download output',
  clear: 'Clear',
  jumpToLatest: 'Jump to latest output',
  exitCode: (code) => `Exit code ${code}`,
  truncated: 'Earlier output was truncated.',
  failed: 'The command could not be run.',
  finished: (command, code) => (code === null || code === undefined || code === 0 ? `${command} finished.` : `${command} finished with exit code ${code}.`),
  noCompletions: 'No completions.',
};

export interface TerminalProps extends Omit<HTMLAttributes<HTMLDivElement>, 'onChange' | 'defaultValue' | 'title'> {
  /** The entries shown. Providing it makes the transcript controlled; update it from `onEntriesChange`. */
  entries?: TerminalEntry[];
  /** Entries shown initially when uncontrolled, e.g. a welcome banner. @default [] */
  defaultEntries?: TerminalEntry[];
  /** Called with the new entries whenever a command starts, streams output, finishes or the terminal is cleared. */
  onEntriesChange?: (entries: TerminalEntry[]) => void;
  /**
   * Runs a command. Return the output as a string or a result object, or a promise of one; stream
   * output with `context.write` and stop when `context.signal` aborts. A thrown error becomes error output.
   * One command runs at a time. Without it the terminal is read-only output.
   */
  onCommand?: (command: string, context: TerminalCommandContext) => TerminalCommandReturn | Promise<TerminalCommandReturn>;
  /** The prompt before the command field, e.g. `~/app $`. Each entry keeps the prompt it was run with. @default '$' */
  prompt?: string;
  /** The command field's text. Providing it makes the field controlled. */
  value?: string;
  /** Initial command field text when uncontrolled. @default '' */
  defaultValue?: string;
  /** Called with the command field's new text. */
  onChange?: (value: string) => void;
  /** Command history, oldest first, recalled with ↑ and ↓. Providing it makes history controlled. */
  history?: string[];
  /** Initial history when uncontrolled, e.g. restored from storage. @default [] */
  defaultHistory?: string[];
  /** Called with the new history after each command, e.g. to persist it. */
  onHistoryChange?: (history: string[]) => void;
  /** Maximum number of history items kept. @default 100 */
  historySize?: number;
  /**
   * Tab completion. Receives the line and the cursor position and returns candidates that replace the
   * word before the cursor. One candidate is inserted; several are narrowed to their common prefix
   * or listed. Tab only completes when the field is not empty, so it still moves focus otherwise.
   */
  onComplete?: (line: string, cursor: number) => string[] | Promise<string[]>;
  /** A command handled by the terminal itself that clears the output. `null` turns it off. @default 'clear' */
  clearCommand?: string | null;
  /** Called after the output was cleared. */
  onClear?: () => void;
  /** Called with the entry when the user cancels a running command. */
  onCancel?: (entry: TerminalEntry) => void;
  /** Disable the command field, e.g. while the target is unavailable. */
  disabled?: boolean;
  /** Placeholder of the command field. */
  placeholder?: string;
  /** Shown when there are no entries. */
  emptyMessage?: ReactNode;
  /** Heading shown in the toolbar. */
  title?: ReactNode;
  /** Show the toolbar with the title, running state, copy, download and clear. @default true */
  toolbar?: boolean;
  /** Extra toolbar content placed before the built-in actions. */
  actions?: ReactNode;
  /** When set, the toolbar offers a download of the plain-text transcript with this file name. */
  downloadFileName?: string;
  /** Wrap long lines instead of scrolling horizontally. @default true */
  wrap?: boolean;
  /** Render ANSI colors and styles. When off, escape sequences are removed. @default true */
  ansi?: boolean;
  /** Turn http and https URLs in the output into links that open in a new tab. @default true */
  linkify?: boolean;
  /** Keep scrolling to new output while the view is at the bottom. @default true */
  follow?: boolean;
  /** Maximum number of entries kept; older ones are dropped. @default 500 */
  maxEntries?: number;
  /** Maximum characters of output kept per entry; earlier output is dropped. @default 1000000 */
  maxOutputLength?: number;
  /** Height of the scrolling area as a CSS length or pixels. @default '20rem' */
  height?: number | string;
  /** `theme` follows the active theme; `dark` keeps a dark terminal in light themes. @default 'theme' */
  appearance?: 'theme' | 'dark';
  /** Announce streamed output to screen readers as it arrives (completion is always announced). @default false */
  announceOutput?: boolean;
  /** Override strings for localization. */
  labels?: Partial<TerminalLabels>;
}

/** Plain-text transcript of entries, as copied or downloaded. */
export function terminalTranscript(entries: TerminalEntry[], labels: Pick<TerminalLabels, 'exitCode' | 'cancelled'> = defaultLabels): string {
  return entries.map((e) => {
    const parts: string[] = [];
    if (e.command !== undefined) parts.push(`${e.prompt ? `${e.prompt} ` : ''}${e.command}`);
    const out = stripAnsi(e.output).replace(/\n$/, '');
    if (out) parts.push(out);
    if (e.status === 'cancelled') parts.push(`^C ${labels.cancelled}`);
    else if (e.exitCode !== null && e.exitCode !== undefined && e.exitCode !== 0) parts.push(labels.exitCode(e.exitCode));
    if (e.note) parts.push(e.note);
    return parts.join('\n');
  }).join('\n');
}

const BOTTOM_SLACK = 24;
const raf: (cb: () => void) => unknown = (cb) => (typeof requestAnimationFrame === 'function' ? requestAnimationFrame(cb) : setTimeout(cb, 16));

function commonPrefix(values: string[]): string {
  let prefix = values[0] ?? '';
  for (const v of values) while (!v.startsWith(prefix)) prefix = prefix.slice(0, -1);
  return prefix;
}

function normalizeResult(result: TerminalCommandReturn): TerminalCommandResult {
  if (result === undefined || result === null) return {};
  return typeof result === 'string' ? { output: result } : result;
}

/**
 * A command console: a prompt, a scrolling transcript of commands and their output with ANSI
 * colors, history, completion, streaming and cancellation. The application runs the commands.
 */
export const Terminal = forwardRef<HTMLDivElement, TerminalProps>(function Terminal(
  {
    entries: entriesProp, defaultEntries = [], onEntriesChange, onCommand, prompt = '$',
    value, defaultValue = '', onChange, history: historyProp, defaultHistory = [], onHistoryChange, historySize = 100,
    onComplete, clearCommand = 'clear', onClear, onCancel, disabled = false, placeholder, emptyMessage,
    title, toolbar = true, actions, downloadFileName, wrap = true, ansi = true, linkify = true, follow = true,
    maxEntries = 500, maxOutputLength = 1_000_000, height = '20rem', appearance = 'theme', announceOutput = false,
    labels: labelsProp, className, style, ...rest
  },
  ref,
) {
  const labels = useMemo(() => ({ ...defaultLabels, ...labelsProp }), [labelsProp]);
  const [entries, setEntries] = useControllableState(entriesProp, defaultEntries, onEntriesChange);
  const [line, setLine] = useControllableState(value, defaultValue, onChange);
  const [history, setHistory] = useControllableState(historyProp, defaultHistory, onHistoryChange);
  const [historyIndex, setHistoryIndex] = useState<number | null>(null);
  const [atBottom, setAtBottom] = useState(true);
  const draft = useRef('');
  const announce = useAnnouncer();
  const { resolvedTheme } = useTheme();
  const idPrefix = useId();
  const seq = useRef(0);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const stick = useRef(true);
  const running = useRef<{ id: string; command: string; controller: AbortController } | null>(null);
  const pending = useRef(new Map<string, string>());
  const flushScheduled = useRef(false);
  const completing = useRef(false);

  const runningEntry = entries.find((e) => e.status === 'running');
  const busy = runningEntry !== undefined;
  const readOnly = !onCommand;

  const nextId = () => `${idPrefix}-${++seq.current}`;

  const limitOutput = useCallback((entry: TerminalEntry, output: string): TerminalEntry => (
    output.length > maxOutputLength
      ? { ...entry, output: output.slice(output.length - maxOutputLength), truncated: true }
      : { ...entry, output }
  ), [maxOutputLength]);

  /** Applies buffered `write` chunks. Batched per animation frame so fast streams render smoothly. */
  const flush = useCallback(() => {
    flushScheduled.current = false;
    if (pending.current.size === 0) return;
    const chunks = pending.current;
    pending.current = new Map();
    setEntries((cur) => cur.map((e) => (chunks.has(e.id) ? limitOutput(e, e.output + chunks.get(e.id)) : e)));
  }, [limitOutput, setEntries]);

  const finish = useCallback((id: string, patch: (e: TerminalEntry) => TerminalEntry) => {
    const chunk = pending.current.get(id) ?? '';
    pending.current.delete(id);
    setEntries((cur) => cur.map((e) => (e.id === id ? patch(chunk ? limitOutput(e, e.output + chunk) : e) : e)));
  }, [limitOutput, setEntries]);

  const clear = useCallback(() => {
    pending.current.clear();
    setEntries((cur) => cur.filter((e) => e.status === 'running'));
    onClear?.();
  }, [onClear, setEntries]);

  const focusInput = () => raf(() => inputRef.current?.focus());

  const cancel = useCallback(() => {
    const job = running.current;
    if (!job) return;
    running.current = null;
    job.controller.abort();
    let cancelled: TerminalEntry | undefined;
    finish(job.id, (e) => (cancelled = { ...e, status: 'cancelled' }));
    if (cancelled) onCancel?.(cancelled);
    announce(labels.cancelled);
  }, [announce, finish, labels.cancelled, onCancel]);

  useEffect(() => () => {
    running.current?.controller.abort();
    running.current = null;
  }, []);

  const run = async (text: string) => {
    const command = text.trim();
    if (!command || running.current || disabled || readOnly) return;
    setLine('');
    setHistoryIndex(null);
    setHistory((h) => (h[h.length - 1] === command ? h : h.concat(command).slice(-historySize)));
    stick.current = true;
    if (clearCommand !== null && command === clearCommand) { clear(); return; }

    const id = nextId();
    const controller = new AbortController();
    running.current = { id, command, controller };
    setEntries((cur) => cur.concat({ id, command, prompt, output: '', status: 'running' }).slice(-maxEntries));
    const isCurrent = () => running.current?.id === id && !controller.signal.aborted;
    const write = (chunk: string) => {
      if (!isCurrent() || !chunk) return;
      pending.current.set(id, (pending.current.get(id) ?? '') + chunk);
      if (!flushScheduled.current) { flushScheduled.current = true; raf(flush); }
    };

    let result: TerminalCommandResult;
    try {
      result = normalizeResult(await onCommand!(command, { write, signal: controller.signal, entryId: id }));
    } catch (error) {
      const message = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
      result = { output: message || labels.failed, tone: 'error' };
    }
    if (!isCurrent()) return;
    running.current = null;
    finish(id, (e) => {
      const output = result.output ? `${e.output}${e.output && !e.output.endsWith('\n') ? '\n' : ''}${result.output}` : e.output;
      return { ...limitOutput(e, output), status: 'done', exitCode: result.exitCode, note: result.note, tone: result.tone ?? e.tone };
    });
    announce(labels.finished(command, result.exitCode));
    focusInput();
  };

  const recall = (direction: -1 | 1) => {
    if (history.length === 0) return;
    if (direction === -1) {
      if (historyIndex === null) draft.current = line;
      const i = historyIndex === null ? history.length - 1 : Math.max(0, historyIndex - 1);
      setHistoryIndex(i);
      setLine(history[i]);
    } else if (historyIndex !== null) {
      const i = historyIndex + 1;
      if (i >= history.length) { setHistoryIndex(null); setLine(draft.current); }
      else { setHistoryIndex(i); setLine(history[i]); }
    }
  };

  const complete = async (input: HTMLInputElement) => {
    if (!onComplete || completing.current) return;
    completing.current = true;
    const cursor = input.selectionStart ?? line.length;
    const before = line.slice(0, cursor);
    const wordStart = before.search(/\S*$/);
    const word = before.slice(wordStart);
    try {
      const candidates = Array.from(new Set(await onComplete(line, cursor)));
      if (candidates.length === 0) { announce(labels.noCompletions); return; }
      const insert = (text: string) => {
        const next = line.slice(0, wordStart) + text + line.slice(cursor);
        setLine(next);
        const pos = wordStart + text.length;
        raf(() => inputRef.current?.setSelectionRange(pos, pos));
      };
      if (candidates.length === 1) {
        const c = candidates[0];
        insert(/[/=]$/.test(c) ? c : `${c} `);
        return;
      }
      const prefix = commonPrefix(candidates);
      if (prefix.length > word.length) { insert(prefix); return; }
      // Nothing more to insert: list the candidates, like a shell's second Tab.
      setEntries((cur) => cur.concat({ id: nextId(), prompt, command: line, output: candidates.join('  '), status: 'done' }).slice(-maxEntries));
      stick.current = true;
    } finally {
      completing.current = false;
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const key = event.key;
    const plainCtrl = event.ctrlKey && !event.metaKey && !event.altKey;
    if (event.nativeEvent.isComposing) return;
    if (key === 'Enter') {
      event.preventDefault();
      void run(line);
    } else if (key === 'ArrowUp') {
      if (history.length) { event.preventDefault(); recall(-1); }
    } else if (key === 'ArrowDown') {
      if (historyIndex !== null) { event.preventDefault(); recall(1); }
    } else if (key === 'Tab' && !event.shiftKey && onComplete && line.trim() && !busy) {
      event.preventDefault();
      void complete(input);
    } else if (plainCtrl && (key === 'c' || key === 'C')) {
      // Leave Ctrl+C alone while text is selected, so it still copies.
      if (input.selectionStart !== input.selectionEnd || !(window.getSelection()?.isCollapsed ?? true)) return;
      event.preventDefault();
      if (running.current) cancel();
      else { setLine(''); setHistoryIndex(null); }
    } else if (plainCtrl && (key === 'l' || key === 'L')) {
      event.preventDefault();
      clear();
    } else if (plainCtrl && (key === 'u' || key === 'U')) {
      event.preventDefault();
      const cursor = input.selectionStart ?? line.length;
      setLine(line.slice(cursor));
      raf(() => inputRef.current?.setSelectionRange(0, 0));
    }
  };

  // Follow new output while the view is pinned to the bottom.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el && follow && stick.current) el.scrollTop = el.scrollHeight;
  }, [entries, follow]);

  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const bottom = el.scrollHeight - el.scrollTop - el.clientHeight <= BOTTOM_SLACK;
    stick.current = bottom;
    setAtBottom(bottom);
  };

  const jumpToLatest = () => {
    const el = scrollRef.current;
    if (!el) return;
    stick.current = true;
    setAtBottom(true);
    el.scrollTop = el.scrollHeight;
    if (!readOnly) inputRef.current?.focus();
  };

  const transcript = useMemo(() => terminalTranscript(entries, labels), [entries, labels]);

  const download = () => {
    const blob = new Blob([`${transcript}\n`], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = downloadFileName ?? 'terminal.log';
    a.click();
    URL.revokeObjectURL(url);
  };

  const darkScheme = THEMES.find((t) => t.name === resolvedTheme)?.scheme === 'dark';
  const forceDark = appearance === 'dark' && !darkScheme;
  const rootStyle = { ...style, '--eui-terminal-height': typeof height === 'number' ? `${height}px` : height } as CSSProperties;

  return (
    <div
      ref={ref}
      className={cx(styles.root, !wrap && styles.nowrap, className)}
      data-eui-theme={forceDark ? 'dark' : undefined}
      data-appearance={appearance}
      style={rootStyle}
      {...rest}
    >
      {toolbar && (
        <div className={styles.toolbar}>
          {title && <div className={styles.title}>{title}</div>}
          {busy && (
            <span className={styles.status}>
              <Spinner size="sm" decorative />
              <span>{labels.running}</span>
            </span>
          )}
          <div className={styles.actions}>
            {actions}
            {busy && <Button size="sm" icon="stop" onClick={() => { cancel(); inputRef.current?.focus(); }}>{labels.cancel}</Button>}
            <CopyButton iconOnly size="sm" neutral value={transcript} label={labels.copy} disabled={entries.length === 0} />
            {downloadFileName !== undefined && <IconButton size="sm" icon="download" label={labels.download} onClick={download} disabled={entries.length === 0} />}
            <IconButton size="sm" icon="eraser" label={labels.clear} onClick={() => { clear(); if (!readOnly) inputRef.current?.focus(); }} disabled={entries.length === 0} />
          </div>
        </div>
      )}
      <div className={styles.viewport}>
        <div
          ref={scrollRef}
          className={styles.screen}
          onScroll={onScroll}
          // Clicking the output focuses the command field, unless the user is selecting text to copy.
          onClick={(e) => { if (!readOnly && (e.target as HTMLElement).closest('a,button') === null && (window.getSelection()?.isCollapsed ?? true)) inputRef.current?.focus(); }}
          // Read-only output has no field to focus, so the scroll area itself takes focus for keyboard scrolling.
          tabIndex={readOnly ? 0 : undefined}
        >
          {entries.length === 0 && emptyMessage && <div className={styles.empty}>{emptyMessage}</div>}
          <div role="log" aria-label={labels.output} aria-live={announceOutput ? 'polite' : 'off'} className={styles.log}>
            {entries.map((entry) => <EntryView key={entry.id} entry={entry} ansi={ansi} linkify={linkify} labels={labels} />)}
          </div>
          {!readOnly && (
            <div className={styles.inputLine}>
              <span className={styles.prompt} aria-hidden="true">{prompt}</span>
              <input
                ref={inputRef}
                className={styles.input}
                value={line}
                onChange={(e) => { setLine(e.target.value); setHistoryIndex(null); }}
                onKeyDown={onKeyDown}
                readOnly={busy}
                disabled={disabled}
                placeholder={busy ? labels.runningPlaceholder : placeholder}
                aria-label={labels.input}
                autoComplete="off"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                enterKeyHint="go"
              />
            </div>
          )}
        </div>
        {!atBottom && (
          <IconButton className={styles.jump} size="sm" variant="secondary" icon="navigation-down-arrow" label={labels.jumpToLatest} onClick={jumpToLatest} />
        )}
      </div>
    </div>
  );
});

const PALETTE = Array.from({ length: 16 }, (_, i) => `var(--eui-terminal-ansi-${i})`);

function cssColor(color: AnsiColor): string {
  if (typeof color === 'string') return color;
  return color < 16 ? PALETTE[color] : xtermColor(color);
}

function segmentStyle(style: AnsiStyle): CSSProperties | undefined {
  if (style.fg === undefined && style.bg === undefined && !style.inverse) return undefined;
  let fg = style.fg !== undefined ? cssColor(style.bold && typeof style.fg === 'number' && style.fg < 8 ? style.fg + 8 : style.fg) : undefined;
  let bg = style.bg !== undefined ? cssColor(style.bg) : undefined;
  if (style.inverse) [fg, bg] = [bg ?? 'var(--eui-terminal-background)', fg ?? 'var(--eui-terminal-foreground)'];
  return { color: fg, backgroundColor: bg };
}

function segmentClass(style: AnsiStyle): string | undefined {
  return cx(style.bold && styles.bold, style.dim && styles.dim, style.italic && styles.italic, style.underline && styles.underline, style.strike && styles.strike) || undefined;
}

const URL_PATTERN = /\bhttps?:\/\/[^\s<>"'`]+/g;

function linkified(text: string): ReactNode {
  URL_PATTERN.lastIndex = 0;
  if (!URL_PATTERN.test(text)) return text;
  URL_PATTERN.lastIndex = 0;
  const out: ReactNode[] = [];
  let last = 0;
  for (let m = URL_PATTERN.exec(text); m; m = URL_PATTERN.exec(text)) {
    const url = m[0].replace(/[.,;:!?)\]}'"]+$/, '');
    if (m.index > last) out.push(text.slice(last, m.index));
    out.push(<a key={m.index} href={url} target="_blank" rel="noopener noreferrer" className={styles.link}>{url}</a>);
    last = m.index + url.length;
    URL_PATTERN.lastIndex = last;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function Segment({ segment, linkify }: { segment: AnsiSegment; linkify: boolean }) {
  const content = linkify ? linkified(segment.text) : segment.text;
  const style = segmentStyle(segment.style);
  const className = segmentClass(segment.style);
  return style || className ? <span style={style} className={className}>{content}</span> : <>{content}</>;
}

const Output = memo(function Output({ text, ansi, linkify, tone }: { text: string; ansi: boolean; linkify: boolean; tone: TerminalTone }) {
  const lines = useMemo(() => (ansi ? parseAnsi(text) : stripAnsi(text).replace(/\n$/, '').split('\n').map((t) => [{ text: t, style: {} }])), [text, ansi]);
  if (lines.length === 0) return null;
  return (
    <pre className={cx(styles.output, tone !== 'default' && styles[`tone-${tone}`])}>
      {lines.map((segments, i) => (
        <span key={i}>
          {segments.map((s, j) => <Segment key={j} segment={s} linkify={linkify} />)}
          {i < lines.length - 1 ? '\n' : null}
        </span>
      ))}
    </pre>
  );
});

const EntryView = memo(function EntryView({ entry, ansi, linkify, labels }: { entry: TerminalEntry; ansi: boolean; linkify: boolean; labels: TerminalLabels }) {
  const code = entry.exitCode;
  const failed = code !== null && code !== undefined && code !== 0;
  return (
    <div className={styles.entry} data-status={entry.status ?? 'done'}
      data-command={entry.command !== undefined || undefined} aria-busy={entry.status === 'running' || undefined}>
      {entry.command !== undefined && (
        <div className={styles.command}>
          {entry.prompt && <span className={styles.prompt}>{entry.prompt} </span>}
          <span>{entry.command}</span>
        </div>
      )}
      {entry.truncated && <div className={styles.note}>{labels.truncated}</div>}
      <Output text={entry.output} ansi={ansi} linkify={linkify} tone={entry.tone ?? 'default'} />
      {entry.status === 'running' && !entry.output && <div className={styles.note}>{labels.running}</div>}
      {entry.status === 'cancelled' && <div className={cx(styles.note, styles.warn)}>^C {labels.cancelled}</div>}
      {failed && entry.status !== 'cancelled' && <div className={cx(styles.note, styles.error)}>{labels.exitCode(code)}</div>}
      {entry.note && <div className={styles.note}>{entry.note}</div>}
    </div>
  );
});
