import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseArgs } from '../src/utils/args.mjs';
import { contrastRatio, parseColor, resolveColor } from '../src/utils/color.mjs';
import { parseCss, validateCssValue } from '../src/utils/css.mjs';
import { toDtcg } from '../src/utils/dtcg.mjs';
import { parsePropsInterface, toKebabCase, toPascalCase } from '../src/utils/repo.mjs';

const OPTIONS = {
  theme: { type: 'string', short: 't' },
  format: { type: 'string', choices: ['json', 'ts'] },
  'dry-run': { type: 'boolean', short: 'n' },
  force: { type: 'boolean' },
};

describe('parseArgs', () => {
  it('treats --eui-* names and negative values as positionals', () => {
    const { positionals, flags } = parseArgs(['set', '--eui-space-1', '-4px', '--theme', 'light'], OPTIONS);
    assert.deepEqual(positionals, ['set', '--eui-space-1', '-4px']);
    assert.equal(flags.theme, 'light');
  });

  it('rejects unknown options with a suggestion', () => {
    assert.throws(() => parseArgs(['--dryrun'], OPTIONS), (e) => e.exitCode === 2 && /--dry-run/.test(e.hint));
  });

  it('supports --key=value, short options, combined short flags and --', () => {
    const { positionals, flags } = parseArgs(['--format=ts', '-t', 'dark', '-n', '--', '--force'], OPTIONS);
    assert.equal(flags.format, 'ts');
    assert.equal(flags.theme, 'dark');
    assert.equal(flags['dry-run'], true);
    assert.deepEqual(positionals, ['--force']);
  });

  it('validates choices and missing values', () => {
    assert.throws(() => parseArgs(['--format', 'yaml'], OPTIONS), /Invalid value "yaml"/);
    assert.throws(() => parseArgs(['--theme'], OPTIONS), /requires a value/);
    assert.throws(() => parseArgs(['--force=yes'], OPTIONS), /does not take a value/);
  });

  it('lets string options take values that start with a single dash', () => {
    assert.equal(parseArgs(['--theme', '-x'], OPTIONS).flags.theme, '-x');
  });
});

describe('colour', () => {
  it('parses every literal form', () => {
    assert.deepEqual(parseColor('#fff'), { r: 255, g: 255, b: 255, a: 1 });
    assert.equal(parseColor('#00000080').a.toFixed(2), '0.50');
    assert.deepEqual(parseColor('rgb(0 0 0 / 0.5)'), { r: 0, g: 0, b: 0, a: 0.5 });
    assert.deepEqual(parseColor('rgba(10, 20, 30, 50%)'), { r: 10, g: 20, b: 30, a: 0.5 });
    assert.deepEqual(parseColor('rebeccapurple'), { r: 102, g: 51, b: 153, a: 1 });
    const hsl = parseColor('hsl(120 100% 25%)');
    assert.deepEqual([Math.round(hsl.r), Math.round(hsl.g), Math.round(hsl.b)], [0, 128, 0]);
    assert.equal(parseColor('not-a-colour'), null);
  });

  it('resolves var(), light-dark() and color-mix()', () => {
    const tokens = new Map([
      ['--a', '#000000'],
      ['--b', 'var(--a)'],
      ['--c', 'light-dark(#ffffff, #000000)'],
      ['--d', 'color-mix(in srgb, #000000 50%, #ffffff)'],
      ['--loop', 'var(--loop)'],
    ]);
    const ctx = (scheme) => ({ lookup: (n) => tokens.get(n), scheme });
    assert.deepEqual(resolveColor('var(--b)', ctx('light')).color, { r: 0, g: 0, b: 0, a: 1 });
    assert.equal(resolveColor('var(--c)', ctx('dark')).color.r, 0);
    assert.equal(resolveColor('var(--c)', ctx('light')).color.r, 255);
    assert.equal(Math.round(resolveColor('var(--d)', ctx('light')).color.r), 128);
    assert.equal(resolveColor('var(--missing, #123456)', ctx('light')).color.g, 0x34);
    assert.match(resolveColor('var(--loop)', ctx('light')).reason, /circular/);
  });

  it('computes WCAG contrast', () => {
    assert.equal(contrastRatio(parseColor('#000'), parseColor('#fff')).toFixed(2), '21.00');
    assert.equal(contrastRatio(parseColor('#777'), parseColor('#fff')).toFixed(2), '4.48');
  });
});

describe('parseCss', () => {
  it('classifies scopes through nested blocks', () => {
    const css = `:root { --eui-a: 1px; }
@media (prefers-reduced-motion: reduce) {
  :root,
  [data-eui-theme] { --eui-d: 0ms; }
}
[data-eui-density='compact'] { --eui-a: 2px; }`;
    const scopes = Object.fromEntries(parseCss(css).declarations.map((d) => [`${d.name}@${d.value}`, d.scope]));
    assert.equal(scopes['--eui-a@1px'], 'root');
    assert.equal(scopes['--eui-d@0ms'], 'reduced-motion');
    assert.equal(scopes['--eui-a@2px'], 'compact');
  });

  it('records exact value offsets', () => {
    const css = ':root {\n  --eui-x: 0 1px 2px rgba(0, 0, 0, 0.2); /* note */\n}';
    const [d] = parseCss(css).declarations;
    assert.equal(css.slice(d.valueStart, d.valueEnd), '0 1px 2px rgba(0, 0, 0, 0.2)');
    assert.equal(d.line, 2);
  });

  it('rejects values that would break the stylesheet', () => {
    assert.equal(validateCssValue('#0057b8'), null);
    assert.equal(validateCssValue('$1'), null);
    assert.match(validateCssValue('4px; } body {'), /";"/);
    assert.match(validateCssValue('calc(1px'), /unmatched/);
    assert.match(validateCssValue(''), /empty/);
  });
});

describe('names and props', () => {
  it('keeps PascalCase acronyms', () => {
    assert.equal(toPascalCase('AIHelper'), 'AIHelper');
    assert.equal(toPascalCase('status-banner'), 'StatusBanner');
    assert.equal(toKebabCase('AIHelper'), 'ai-helper');
  });

  it('parses the named Props interface, multi-line members and full @default values', () => {
    const source = `
export interface ItemProps { /** Item. */ id: string; }
export interface ThingProps extends HTMLAttributes<HTMLDivElement> {
  /** Label text. @default 'Show more' */
  label?: string;
  /** Change handler. */
  onChange?: (
    value: string,
  ) => void;
  undocumented: number;
}`;
    const { interfaceName, props } = parsePropsInterface(source, 'Thing');
    assert.equal(interfaceName, 'ThingProps');
    assert.deepEqual(props.map((p) => p.name), ['label', 'onChange', 'undocumented']);
    assert.equal(props[0].defaultValue, "'Show more'");
    assert.equal(props[1].type, '( value: string, ) => void');
    assert.equal(props[2].hasJsDoc, false);
  });
});

describe('toDtcg', () => {
  it('emits aliases and structured values', () => {
    const tokens = new Map([
      ['--eui-color-primary', '#0a6ed1'],
      ['--eui-color-link', 'var(--eui-color-primary)'],
      ['--eui-space-4', '16px'],
      ['--eui-duration-fast', '100ms'],
      ['--eui-easing-standard', 'cubic-bezier(0.2, 0, 0.38, 0.9)'],
      ['--eui-shadow-sm', '0 1px 2px rgba(0, 0, 0, 0.2)'],
      ['--eui-focus-style', 'solid'],
    ]);
    const { document, unconverted } = toDtcg(tokens);
    assert.equal(document.color.link.$value, '{color.primary}');
    assert.equal(document.color.link.$type, 'color');
    assert.equal(document.color.primary.$value.hex, '#0a6ed1');
    assert.deepEqual(document.space['4'].$value, { value: 16, unit: 'px' });
    assert.deepEqual(document.duration.fast.$value, { value: 100, unit: 'ms' });
    assert.deepEqual(document.easing.standard.$value, [0.2, 0, 0.38, 0.9]);
    assert.equal(document.shadow.sm.$value.color.alpha, 0.2);
    assert.deepEqual(unconverted, ['--eui-focus-style']);
  });
});
