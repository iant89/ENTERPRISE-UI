import { describe, expect, it } from 'vitest';
import { applySgr, parseAnsi, stripAnsi, xtermColor } from './ansi';

const text = (input: string) => parseAnsi(input).map((line) => line.map((s) => s.text).join(''));

describe('parseAnsi', () => {
  it('splits lines and ignores one trailing newline', () => {
    expect(text('a\nb\n')).toEqual(['a', 'b']);
    expect(text('a\r\n\r\nb')).toEqual(['a', '', 'b']);
    expect(parseAnsi('')).toEqual([]);
  });

  it('applies 16, 256 and 24-bit colors and attributes', () => {
    const [line] = parseAnsi('\x1b[1;31merr\x1b[0m ok \x1b[38;5;208mx\x1b[48;2;1;2;3my\x1b[22;39m');
    expect(line).toEqual([
      { text: 'err', style: { bold: true, fg: 1 } },
      { text: ' ok ', style: {} },
      { text: 'x', style: { fg: 208 } },
      { text: 'y', style: { fg: 208, bg: 'rgb(1, 2, 3)' } },
    ]);
  });

  it('overwrites on carriage return and backspace, and erases with CSI K', () => {
    expect(text('10%\r50%\r100%\n')).toEqual(['100%']);
    expect(text('downloading…\r\x1b[Kdone')).toEqual(['done']);
    expect(text('abc\b\bX')).toEqual(['aXc']);
    expect(text('hello\x1b[3GY')).toEqual(['heYlo']);
  });

  it('drops OSC titles, other escapes and control characters', () => {
    expect(text('\x1b]0;title\x07a\x1b[?25lb\x07c\x1b=d\x1b(B\x1b[me')).toEqual(['abcde']);
  });

  it('hides an escape sequence cut off at the end of a streamed chunk', () => {
    expect(text('ok \x1b[3')).toEqual(['ok ']);
    expect(text('ok \x1b')).toEqual(['ok ']);
  });
});

describe('ansi helpers', () => {
  it('stripAnsi removes sequences', () => {
    expect(stripAnsi('\x1b[32mgreen\x1b[0m \x1b]8;;http://x\x07link')).toBe('green link');
  });

  it('applySgr resets and maps bright colors', () => {
    expect(applySgr({ bold: true }, '0')).toEqual({});
    expect(applySgr({}, '92;104')).toEqual({ fg: 10, bg: 12 });
  });

  it('xtermColor covers the cube and the gray ramp', () => {
    expect(xtermColor(16)).toBe('rgb(0, 0, 0)');
    expect(xtermColor(196)).toBe('rgb(255, 0, 0)');
    expect(xtermColor(244)).toBe('rgb(128, 128, 128)');
  });
});
