import { describe, expect, it, vi } from 'vitest';
import { act, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { axeViolations, renderWithTheme } from '../../../tests/utils';
import { Terminal, terminalTranscript, type TerminalCommandContext, type TerminalEntry } from './Terminal';

const field = () => screen.getByRole('textbox', { name: 'Command' });
const log = () => screen.getByRole('log', { name: 'Terminal output' });

describe('Terminal', () => {
  it('runs a command and shows the prompt, command, output and a non-zero exit code', async () => {
    const onCommand = vi.fn().mockResolvedValue({ output: 'no such file', exitCode: 2 });
    const { user, container } = renderWithTheme(<Terminal onCommand={onCommand} prompt="~/app $" title="Console" className="extra" />);
    expect(log().closest('.extra')).not.toBeNull();
    await user.type(field(), '  cat missing  {Enter}');
    expect(onCommand).toHaveBeenCalledWith('cat missing', expect.objectContaining({ entryId: expect.any(String) }));
    await waitFor(() => expect(log()).toHaveTextContent('no such file'));
    expect(log()).toHaveTextContent('~/app $ cat missing');
    expect(log()).toHaveTextContent('Exit code 2');
    expect(field()).toHaveValue('');
    expect(await axeViolations(container)).toEqual([]);
  });

  it('accepts a plain string result and renders ANSI colors with links', async () => {
    const { user, container } = renderWithTheme(<Terminal onCommand={() => '\x1b[31mred\x1b[0m see https://example.com/docs.'} />);
    await user.type(field(), 'x{Enter}');
    const red = await screen.findByText('red');
    expect(red.getAttribute('style')).toContain('var(--eui-terminal-ansi-1)');
    expect(screen.getByRole('link', { name: 'https://example.com/docs' })).toHaveAttribute('rel', 'noopener noreferrer');
    expect(container.textContent).not.toContain('\x1b');
  });

  it('streams output through write and finishes with the returned result', async () => {
    let ctx!: TerminalCommandContext;
    let resolve!: (v: { exitCode: number }) => void;
    const { user } = renderWithTheme(<Terminal onCommand={(_, c) => { ctx = c; return new Promise((r) => { resolve = r; }); }} />);
    await user.type(field(), 'build{Enter}');
    expect(screen.getAllByText('Running…').length).toBeGreaterThan(0);
    expect(field()).toHaveAttribute('readonly');
    expect(log().querySelector('[aria-busy="true"]')).not.toBeNull();
    act(() => { ctx.write('step 1\n'); ctx.write('step 2\n'); });
    await waitFor(() => expect(log()).toHaveTextContent('step 1 step 2'));
    await act(async () => { resolve({ exitCode: 0 }); });
    await waitFor(() => expect(field()).not.toHaveAttribute('readonly'));
    expect(log()).not.toHaveTextContent('Exit code');
  });

  it('cancels a running command with Ctrl+C, aborts the signal and ignores later output', async () => {
    let ctx!: TerminalCommandContext;
    const onCancel = vi.fn();
    const { user } = renderWithTheme(<Terminal onCancel={onCancel} onCommand={(_, c) => { ctx = c; return new Promise(() => {}); }} />);
    await user.type(field(), 'sleep 100{Enter}');
    await user.keyboard('{Control>}c{/Control}');
    expect(ctx.signal.aborted).toBe(true);
    expect(onCancel).toHaveBeenCalledWith(expect.objectContaining({ command: 'sleep 100', status: 'cancelled' }));
    expect(log()).toHaveTextContent('^C Cancelled');
    act(() => ctx.write('late'));
    await new Promise((r) => setTimeout(r, 30));
    expect(log()).not.toHaveTextContent('late');
    expect(field()).not.toHaveAttribute('readonly');
  });

  it('cancels from the toolbar button', async () => {
    let signal!: AbortSignal;
    const { user } = renderWithTheme(<Terminal onCommand={(_, c) => { signal = c.signal; return new Promise(() => {}); }} />);
    await user.type(field(), 'tail -f{Enter}');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(signal.aborted).toBe(true);
    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
  });

  it('turns a thrown error into error output', async () => {
    const { user } = renderWithTheme(<Terminal onCommand={() => { throw new Error('Container is not running'); }} />);
    await user.type(field(), 'ls{Enter}');
    const out = await screen.findByText('Container is not running');
    expect(out.closest('pre')?.className).toMatch(/tone-error/);
  });

  it('recalls history with arrow keys and restores the draft', async () => {
    const onHistoryChange = vi.fn();
    const { user } = renderWithTheme(<Terminal onCommand={() => ''} defaultHistory={['ls']} onHistoryChange={onHistoryChange} />);
    await user.type(field(), 'pwd{Enter}');
    expect(onHistoryChange).toHaveBeenLastCalledWith(['ls', 'pwd']);
    await user.type(field(), 'dra');
    await user.keyboard('{ArrowUp}');
    expect(field()).toHaveValue('pwd');
    await user.keyboard('{ArrowUp}{ArrowUp}');
    expect(field()).toHaveValue('ls');
    await user.keyboard('{ArrowDown}');
    expect(field()).toHaveValue('pwd');
    await user.keyboard('{ArrowDown}');
    expect(field()).toHaveValue('dra');
  });

  it('clears with the clear command, Ctrl+L and the toolbar, keeping history', async () => {
    const onClear = vi.fn();
    const onCommand = vi.fn(() => 'hello');
    const { user } = renderWithTheme(<Terminal onCommand={onCommand} onClear={onClear} />);
    await user.type(field(), 'echo{Enter}');
    await screen.findByText('hello');
    await user.type(field(), 'clear{Enter}');
    expect(onCommand).toHaveBeenCalledTimes(1);
    expect(log()).toBeEmptyDOMElement();
    await user.type(field(), 'echo{Enter}');
    await screen.findByText('hello');
    await user.keyboard('{Control>}l{/Control}');
    expect(log()).toBeEmptyDOMElement();
    await user.type(field(), 'echo{Enter}');
    await screen.findByText('hello');
    await user.click(screen.getByRole('button', { name: 'Clear' }));
    expect(log()).toBeEmptyDOMElement();
    expect(onClear).toHaveBeenCalledTimes(3);
    await user.keyboard('{ArrowUp}');
    expect(field()).toHaveValue('echo');
  });

  it('Ctrl+C on an idle line discards it and Ctrl+U deletes before the cursor', async () => {
    const { user } = renderWithTheme(<Terminal onCommand={() => ''} />);
    await user.type(field(), 'rm -rf build');
    await user.keyboard('{Control>}c{/Control}');
    expect(field()).toHaveValue('');
    await user.type(field(), 'git status');
    await user.keyboard('{Control>}u{/Control}');
    expect(field()).toHaveValue('');
  });

  it('completes the word before the cursor, narrows to a prefix and lists choices', async () => {
    const files = ['package.json', 'package-lock.json', 'src/'];
    const onComplete = vi.fn((line: string) => {
      const word = line.split(' ').pop() ?? '';
      return files.filter((f) => f.startsWith(word));
    });
    const { user } = renderWithTheme(<Terminal onCommand={() => ''} onComplete={onComplete} />);
    await user.type(field(), 'cat s');
    await user.keyboard('{Tab}');
    await waitFor(() => expect(field()).toHaveValue('cat src/'));
    await user.clear(field());
    await user.type(field(), 'cat p');
    await user.keyboard('{Tab}');
    await waitFor(() => expect(field()).toHaveValue('cat package'));
    await user.keyboard('{Tab}');
    await waitFor(() => expect(log()).toHaveTextContent('package.json package-lock.json'));
    expect(field()).toHaveFocus();
  });

  it('lets Tab move focus when the line is empty', async () => {
    const { user } = renderWithTheme(<><Terminal onCommand={() => ''} onComplete={() => ['x']} /><button type="button">After</button></>);
    await user.click(field());
    await user.tab();
    expect(screen.getByRole('button', { name: 'After' })).toHaveFocus();
  });

  it('supports controlled entries, prompt and value', async () => {
    function Controlled() {
      const [entries, setEntries] = useState<TerminalEntry[]>([{ id: 'w', output: 'Welcome' }]);
      const [cwd, setCwd] = useState('~');
      return (
        <Terminal
          entries={entries}
          onEntriesChange={setEntries}
          prompt={`${cwd} $`}
          onCommand={(cmd) => { if (cmd.startsWith('cd ')) setCwd(cmd.slice(3)); return { exitCode: 0 }; }}
        />
      );
    }
    const { user } = renderWithTheme(<Controlled />);
    expect(log()).toHaveTextContent('Welcome');
    await user.type(field(), 'cd /srv{Enter}');
    await user.type(field(), 'ls{Enter}');
    await waitFor(() => expect(log()).toHaveTextContent('/srv $ ls'));
    expect(log()).toHaveTextContent('~ $ cd /srv');
  });

  it('is read-only output without onCommand, with a focusable scroll area', async () => {
    const { container } = renderWithTheme(<Terminal defaultEntries={[{ id: '1', output: 'line' }]} downloadFileName="build.log" />);
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.getByRole('button', { name: 'Download output' })).toBeEnabled();
    expect(log().parentElement).toHaveAttribute('tabindex', '0');
    expect(await axeViolations(container)).toEqual([]);
  });

  it('disables the field and shows the empty message', () => {
    renderWithTheme(<Terminal onCommand={() => ''} disabled placeholder="Start the app first" emptyMessage="Nothing yet" />);
    expect(field()).toBeDisabled();
    expect(field()).toHaveAttribute('placeholder', 'Start the app first');
    expect(screen.getByText('Nothing yet')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Clear' })).toBeDisabled();
  });

  it('keeps the newest entries and the tail of long output', async () => {
    const { user } = renderWithTheme(<Terminal onCommand={(c) => `${c}-0123456789`} maxEntries={2} maxOutputLength={5} />);
    for (const c of ['a', 'b', 'c']) await user.type(field(), `${c}{Enter}`);
    await waitFor(() => expect(log().children).toHaveLength(2));
    expect(log()).not.toHaveTextContent('$ a');
    expect(log()).toHaveTextContent('56789');
    expect(log()).toHaveTextContent('Earlier output was truncated.');
  });

  it('localizes labels', async () => {
    const { user } = renderWithTheme(<Terminal onCommand={() => ({ exitCode: 1 })} labels={{ input: 'Befehl', exitCode: (c) => `Beendet mit ${c}` }} />);
    await user.type(screen.getByRole('textbox', { name: 'Befehl' }), 'x{Enter}');
    expect(await screen.findByText('Beendet mit 1')).toBeInTheDocument();
  });

  it('forces a dark terminal in a light theme', () => {
    const { container } = renderWithTheme(<Terminal appearance="dark" />);
    expect(container.querySelector('[data-appearance="dark"]')).toHaveAttribute('data-eui-theme', 'dark');
  });
});

describe('terminalTranscript', () => {
  it('writes prompts, plain output, exit codes and cancellation', () => {
    expect(terminalTranscript([
      { id: '1', output: 'Welcome\n' },
      { id: '2', prompt: '$', command: 'false', output: '\x1b[31mboom\x1b[0m', exitCode: 1 },
      { id: '3', prompt: '$', command: 'sleep', output: '', status: 'cancelled' },
    ])).toBe('Welcome\n$ false\nboom\nExit code 1\n$ sleep\n^C Cancelled');
  });
});
