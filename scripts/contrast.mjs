// Quick WCAG contrast checker for theme token pairs: node scripts/contrast.mjs
import { readFileSync } from 'node:fs';
import { CONTRAST_PAIRS as pairs } from './contrast-pairs.mjs';

const themes = ['light', 'dark', 'high-contrast', 'sap-horizon', 'sap-horizon-dark', 'sap-fiori-3', 'sap-fiori-3-dark'];

const lum = (hex) => {
  const v = hex.replace('#', '');
  const rgb = [0, 2, 4].map((i) => parseInt(v.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
};
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

let failed = 0;
for (const theme of themes) {
  const css = readFileSync(new URL(`../src/themes/${theme}.css`, import.meta.url), 'utf8');
  const vars = Object.fromEntries([...css.matchAll(/--eui-color-([\w-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1], m[2]]));
  for (const [fg, bg, min] of pairs) {
    if (!vars[fg] || !vars[bg]) { failed++; console.log(`${theme}: missing or unsupported hex token for ${fg} on ${bg}`); continue; }
    const r = ratio(vars[fg], vars[bg]);
    if (r < min) { failed++; console.log(`${theme}: ${fg} on ${bg} = ${r.toFixed(2)} (< ${min})`); }
  }
}
console.log(failed ? `${failed} failing pairs` : 'All contrast pairs pass');
process.exit(failed ? 1 : 0);
