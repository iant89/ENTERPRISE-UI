/**
 * WCAG contrast evaluation of theme colour tokens.
 *
 * Pairs come from scripts/contrast-pairs.mjs in the repository (shared with scripts/contrast.mjs),
 * so the CLI and the repository check can never drift apart. Colours are resolved through the
 * cascade (foundation → light :root → theme), including var(), light-dark() and color-mix().
 */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { composite, contrastRatio, resolveColor, toHex } from './color.mjs';
import { discoverThemes, layeredTokens, themePath, themeScheme } from './repo.mjs';

/** Loads [fg, bg, min] pairs from the repository. */
export async function loadContrastPairs(root) {
  const file = join(root, 'scripts', 'contrast-pairs.mjs');
  if (!existsSync(file)) {
    throw new Error('scripts/contrast-pairs.mjs not found; it defines the contrast pairs the CLI checks.');
  }
  const mod = await import(pathToFileURL(file).href);
  if (!Array.isArray(mod.CONTRAST_PAIRS)) throw new Error('scripts/contrast-pairs.mjs does not export CONTRAST_PAIRS.');
  return mod.CONTRAST_PAIRS;
}

const WHITE = { r: 255, g: 255, b: 255, a: 1 };
const BLACK = { r: 0, g: 0, b: 0, a: 1 };

/**
 * Evaluates every pair for one theme.
 * Each result: { fg, bg, min, ratio, status: 'pass' | 'fail' | 'unresolved', fgHex, bgHex, reason }.
 */
export function evaluateTheme(root, theme, pairs, overrides = new Map()) {
  const tokens = layeredTokens(root, theme, overrides);
  const file = themePath(root, theme);
  const scheme = themeScheme(overrides.get(file) ?? (existsSync(file) ? readFileSync(file, 'utf8') : ''));
  const ctx = { lookup: (name) => tokens.get(name), scheme };
  const canvas = scheme === 'dark' ? BLACK : WHITE;

  const backdrop = (() => {
    const r = resolveColor('var(--eui-color-background)', ctx);
    return r.ok ? composite(r.color, canvas) : canvas;
  })();

  return pairs.map(([fgName, bgName, min]) => {
    const fg = `--eui-color-${fgName}`;
    const bg = `--eui-color-${bgName}`;
    const base = { fg, bg, min, ratio: null, fgHex: null, bgHex: null, reason: null };
    const bgResult = resolveColor(`var(${bg})`, ctx);
    if (!bgResult.ok) return { ...base, status: 'unresolved', reason: bgResult.reason };
    const fgResult = resolveColor(`var(${fg})`, ctx);
    if (!fgResult.ok) return { ...base, status: 'unresolved', reason: fgResult.reason };
    const bgColor = bgResult.color.a < 1 ? composite(bgResult.color, backdrop) : bgResult.color;
    const fgColor = fgResult.color.a < 1 ? composite(fgResult.color, bgColor) : fgResult.color;
    const ratio = contrastRatio(fgColor, bgColor);
    return {
      ...base,
      ratio,
      fgHex: toHex(fgResult.color),
      bgHex: toHex(bgResult.color),
      fgRgb: fgColor,
      bgRgb: bgColor,
      status: ratio + 1e-9 >= min ? 'pass' : 'fail',
    };
  });
}

/** Evaluates several themes: [{ theme, scheme, results }]. */
export function evaluateThemes(root, pairs, { themes = discoverThemes(root), overrides = new Map() } = {}) {
  return themes.map((theme) => ({ theme, results: evaluateTheme(root, theme, pairs, overrides) }));
}

const pairKey = (theme, r) => `${theme}|${r.fg}|${r.bg}`;

/**
 * Pairs that pass (or resolve) before a change but not after it: the regressions a change introduces.
 * Problems that already existed are reported separately and never block an unrelated edit.
 */
export function diffContrast(before, after) {
  const previous = new Map();
  for (const { theme, results } of before) for (const r of results) previous.set(pairKey(theme, r), r);
  const regressions = [];
  const existing = [];
  for (const { theme, results } of after) {
    for (const r of results) {
      if (r.status === 'pass') continue;
      const old = previous.get(pairKey(theme, r));
      const entry = { theme, ...r, previousRatio: old?.ratio ?? null, previousStatus: old?.status ?? null };
      if (old && old.status !== 'pass') existing.push(entry);
      else regressions.push(entry);
    }
  }
  return { regressions, existing };
}
