import { describe, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import { axeViolations, renderWithTheme } from '../../../tests/utils';
import { ThemeProvider } from '../../themes';
import { LogViewer, detectLogTone } from './LogViewer';

const lines = ['boot ok', 'WARN disk at 91%', 'ERROR upstream failed', 'request ok'];

describe('LogViewer', () => {
  it('renders lines in a labelled log region with a summary', () => {
    renderWithTheme(<LogViewer lines={lines} />);
    const log = screen.getByRole('log', { name: 'Log output' });
    expect(within(log).getAllByText(/./)).toHaveLength(4);
    expect(screen.getByText('4 lines')).toBeInTheDocument();
  });

  it('filters to matching lines and highlights the match', async () => {
    const { user } = renderWithTheme(<LogViewer lines={lines} />);
    await user.type(screen.getByRole('searchbox', { name: 'Search log' }), 'ok');
    const log = screen.getByRole('log');
    expect(log.querySelectorAll('mark')).toHaveLength(2);
    expect(screen.queryByText('ERROR upstream failed')).toBeNull();
    expect(screen.getByText('2 of 4 lines match')).toBeInTheDocument();
  });

  it('says when nothing matches', async () => {
    const { user } = renderWithTheme(<LogViewer lines={lines} />);
    await user.type(screen.getByRole('searchbox'), 'zzz');
    expect(screen.getByText('No lines match your search.')).toBeInTheDocument();
  });

  it('pause freezes the view, counts new lines and resume shows them', async () => {
    const { user, rerender } = renderWithTheme(<LogViewer lines={lines} />);
    await user.click(screen.getByRole('button', { name: 'Pause' }));
    rerender(<ThemeProvider><LogViewer lines={[...lines, 'new 1', 'new 2']} /></ThemeProvider>);
    expect(screen.queryByText('new 1')).toBeNull();
    const resume = screen.getByRole('button', { name: 'Resume (2 new)' });
    expect(resume).toHaveAttribute('aria-pressed', 'true');
    await user.click(resume);
    expect(screen.getByText('new 2')).toBeInTheDocument();
  });

  it('is controllable: paused, search and autoScroll', async () => {
    const onPausedChange = vi.fn();
    const onAutoScrollChange = vi.fn();
    const { user } = renderWithTheme(<LogViewer lines={lines} paused={false} onPausedChange={onPausedChange} autoScroll onAutoScrollChange={onAutoScrollChange} />);
    await user.click(screen.getByRole('button', { name: 'Pause' }));
    expect(onPausedChange).toHaveBeenCalledWith(true);
    await user.click(screen.getByRole('checkbox', { name: 'Auto-scroll' }));
    expect(onAutoScrollChange).toHaveBeenCalledWith(false);
  });

  it('tints error and warning lines and accepts a custom tone function', () => {
    expect(detectLogTone('ERROR x')).toBe('error');
    expect(detectLogTone('warning: y')).toBe('warning');
    expect(detectLogTone('fine')).toBeUndefined();
    renderWithTheme(<LogViewer lines={['a', 'b']} getLineTone={(l) => (l === 'a' ? 'error' : undefined)} />);
    expect(screen.getByText('a').className).toMatch(/error/);
    expect(screen.getByText('b').className).not.toMatch(/error/);
  });

  it('renders only the newest maxRenderedLines and says so', () => {
    renderWithTheme(<LogViewer lines={['l1', 'l2', 'l3']} maxRenderedLines={2} />);
    expect(screen.queryByText('l1')).toBeNull();
    expect(screen.getByText('1 older lines are not shown.')).toBeInTheDocument();
  });

  it('shows loading and empty states, and localizes labels', () => {
    renderWithTheme(<LogViewer lines={[]} loading labels={{ loading: 'Lese Protokollâ€¦', log: 'Protokoll' }} />);
    expect(screen.getByText('Lese Protokollâ€¦')).toBeInTheDocument();
    expect(screen.getByRole('log', { name: 'Protokoll' })).toHaveAttribute('aria-busy', 'true');
  });

  it('shows the empty message when there are no lines', () => {
    renderWithTheme(<LogViewer lines={[]} />);
    expect(screen.getByText('No log entries.')).toBeInTheDocument();
  });

  it('forwards ref, className and native attributes; toolbar can be hidden', () => {
    const ref = { current: null as HTMLDivElement | null };
    renderWithTheme(<LogViewer ref={ref} lines={lines} className="extra" data-testid="lv" toolbar={false} />);
    expect(ref.current).toBe(screen.getByTestId('lv'));
    expect(ref.current).toHaveClass('extra');
    expect(screen.queryByRole('button', { name: 'Pause' })).toBeNull();
  });

  it('has no axe violations', async () => {
    const { container } = renderWithTheme(<LogViewer lines={lines} toolbarStart={<span>Lines</span>} />);
    expect(await axeViolations(container)).toEqual([]);
  });
});
