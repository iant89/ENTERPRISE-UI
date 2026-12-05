/**
 * CSS colour parsing and WCAG 2.x contrast.
 *
 * Supports #rgb, #rgba, #rrggbb, #rrggbbaa, rgb()/rgba() and hsl()/hsla() (comma and space
 * syntax), named colours, var() references (with fallbacks), light-dark() and color-mix()
 * in srgb, srgb-linear or oklab. Translucent colours are composited before measuring.
 */

const NAMED = Object.fromEntries(
  (
    'aliceblue:f0f8ff antiquewhite:faebd7 aqua:00ffff aquamarine:7fffd4 azure:f0ffff beige:f5f5dc bisque:ffe4c4 ' +
    'black:000000 blanchedalmond:ffebcd blue:0000ff blueviolet:8a2be2 brown:a52a2a burlywood:deb887 cadetblue:5f9ea0 ' +
    'chartreuse:7fff00 chocolate:d2691e coral:ff7f50 cornflowerblue:6495ed cornsilk:fff8dc crimson:dc143c cyan:00ffff ' +
    'darkblue:00008b darkcyan:008b8b darkgoldenrod:b8860b darkgray:a9a9a9 darkgreen:006400 darkgrey:a9a9a9 ' +
    'darkkhaki:bdb76b darkmagenta:8b008b darkolivegreen:556b2f darkorange:ff8c00 darkorchid:9932cc darkred:8b0000 ' +
    'darksalmon:e9967a darkseagreen:8fbc8f darkslateblue:483d8b darkslategray:2f4f4f darkslategrey:2f4f4f ' +
    'darkturquoise:00ced1 darkviolet:9400d3 deeppink:ff1493 deepskyblue:00bfff dimgray:696969 dimgrey:696969 ' +
    'dodgerblue:1e90ff firebrick:b22222 floralwhite:fffaf0 forestgreen:228b22 fuchsia:ff00ff gainsboro:dcdcdc ' +
    'ghostwhite:f8f8ff gold:ffd700 goldenrod:daa520 gray:808080 green:008000 greenyellow:adff2f grey:808080 ' +
    'honeydew:f0fff0 hotpink:ff69b4 indianred:cd5c5c indigo:4b0082 ivory:fffff0 khaki:f0e68c lavender:e6e6fa ' +
    'lavenderblush:fff0f5 lawngreen:7cfc00 lemonchiffon:fffacd lightblue:add8e6 lightcoral:f08080 lightcyan:e0ffff ' +
    'lightgoldenrodyellow:fafad2 lightgray:d3d3d3 lightgreen:90ee90 lightgrey:d3d3d3 lightpink:ffb6c1 ' +
    'lightsalmon:ffa07a lightseagreen:20b2aa lightskyblue:87cefa lightslategray:778899 lightslategrey:778899 ' +
    'lightsteelblue:b0c4de lightyellow:ffffe0 lime:00ff00 limegreen:32cd32 linen:faf0e6 magenta:ff00ff maroon:800000 ' +
    'mediumaquamarine:66cdaa mediumblue:0000cd mediumorchid:ba55d3 mediumpurple:9370db mediumseagreen:3cb371 ' +
    'mediumslateblue:7b68ee mediumspringgreen:00fa9a mediumturquoise:48d1cc mediumvioletred:c71585 ' +
    'midnightblue:191970 mintcream:f5fffa mistyrose:ffe4e1 moccasin:ffe4b5 navajowhite:ffdead navy:000080 ' +
    'oldlace:fdf5e6 olive:808000 olivedrab:6b8e23 orange:ffa500 orangered:ff4500 orchid:da70d6 palegoldenrod:eee8aa ' +
    'palegreen:98fb98 paleturquoise:afeeee palevioletred:db7093 papayawhip:ffefd5 peachpuff:ffdab9 peru:cd853f ' +
    'pink:ffc0cb plum:dda0dd powderblue:b0e0e6 purple:800080 rebeccapurple:663399 red:ff0000 rosybrown:bc8f8f ' +
    'royalblue:4169e1 saddlebrown:8b4513 salmon:fa8072 sandybrown:f4a460 seagreen:2e8b57 seashell:fff5ee ' +
    'sienna:a0522d silver:c0c0c0 skyblue:87ceeb slateblue:6a5acd slategray:708090 slategrey:708090 snow:fffafa ' +
    'springgreen:00ff7f steelblue:4682b4 tan:d2b48c teal:008080 thistle:d8bfd8 tomato:ff6347 turquoise:40e0d0 ' +
    'violet:ee82ee wheat:f5deb3 white:ffffff whitesmoke:f5f5f5 yellow:ffff00 yellowgreen:9acd32'
  )
    .split(' ')
    .map((entry) => entry.split(':')),
);

/** Splits a function argument list on top-level commas. */
export function splitTopLevel(text, separator = ',') {
  const parts = [];
  let depth = 0;
  let current = '';
  for (const ch of text) {
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    if (ch === separator && depth === 0) {
      parts.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

function parseHex(value) {
  const hex = value.slice(1);
  if (!/^[0-9a-f]+$/i.test(hex) || ![3, 4, 6, 8].includes(hex.length)) return null;
  const full = hex.length <= 4 ? [...hex].map((ch) => ch + ch).join('') : hex;
  return {
    r: parseInt(full.slice(0, 2), 16),
    g: parseInt(full.slice(2, 4), 16),
    b: parseInt(full.slice(4, 6), 16),
    a: full.length === 8 ? parseInt(full.slice(6, 8), 16) / 255 : 1,
  };
}

function parseChannel(text, scale) {
  const t = text.trim();
  if (t === 'none') return 0;
  if (t.endsWith('%')) return (parseFloat(t) / 100) * scale;
  const n = parseFloat(t);
  return Number.isNaN(n) ? NaN : n;
}

function parseAlpha(text) {
  if (text === undefined) return 1;
  const t = text.trim();
  const n = t.endsWith('%') ? parseFloat(t) / 100 : parseFloat(t);
  return Number.isNaN(n) ? NaN : clamp(n, 0, 1);
}

/** Arguments of rgb()/hsl() in either `a, b, c[, d]` or `a b c[ / d]` syntax. */
function functionArgs(inner) {
  if (inner.includes(',')) return inner.split(',').map((s) => s.trim());
  const [main, alpha] = inner.split('/');
  const parts = main.trim().split(/\s+/);
  return alpha !== undefined ? [...parts, alpha.trim()] : parts;
}

function hslToRgb(h, s, l) {
  const hue = (((h % 360) + 360) % 360) / 360;
  const f = (n) => {
    const k = (n + hue * 12) % 12;
    return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return { r: f(0) * 255, g: f(8) * 255, b: f(4) * 255 };
}

/** Parses a literal CSS colour. Returns { r, g, b, a } (0-255, alpha 0-1) or null. */
export function parseColor(input) {
  const value = String(input).trim().toLowerCase();
  if (value.startsWith('#')) return parseHex(value);
  if (value === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };
  if (NAMED[value]) return parseHex(`#${NAMED[value]}`);

  const fn = value.match(/^(rgba?|hsla?)\((.*)\)$/);
  if (!fn) return null;
  const args = functionArgs(fn[2]);
  if (args.length < 3 || args.length > 4) return null;

  let color;
  if (fn[1].startsWith('rgb')) {
    const [r, g, b] = args.slice(0, 3).map((a) => parseChannel(a, 255));
    color = { r, g, b };
  } else {
    const h = parseFloat(args[0]);
    const s = parseChannel(args[1], 1) / (args[1].trim().endsWith('%') ? 1 : 100);
    const l = parseChannel(args[2], 1) / (args[2].trim().endsWith('%') ? 1 : 100);
    color = hslToRgb(h, clamp(s, 0, 1), clamp(l, 0, 1));
  }
  const a = parseAlpha(args[3]);
  if ([color.r, color.g, color.b, a].some((n) => Number.isNaN(n))) return null;
  return { r: clamp(color.r, 0, 255), g: clamp(color.g, 0, 255), b: clamp(color.b, 0, 255), a };
}

const toLinear = (v) => {
  const s = v / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};
const fromLinear = (v) => 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);

function toOklab({ r, g, b }) {
  const [lr, lg, lb] = [r, g, b].map(toLinear);
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function fromOklab([L, A, B]) {
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  return {
    r: clamp(fromLinear(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s), 0, 255),
    g: clamp(fromLinear(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s), 0, 255),
    b: clamp(fromLinear(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s), 0, 255),
  };
}

const SPACES = {
  srgb: { to: ({ r, g, b }) => [r, g, b], from: ([r, g, b]) => ({ r, g, b }) },
  'srgb-linear': {
    to: ({ r, g, b }) => [r, g, b].map(toLinear),
    from: (v) => {
      const [r, g, b] = v.map((x) => clamp(fromLinear(x), 0, 255));
      return { r, g, b };
    },
  },
  oklab: { to: toOklab, from: fromOklab },
};

/** CSS Color 5 color-mix(), with premultiplied alpha. */
function mixColors(space, c1, p1, c2, p2) {
  let w1 = p1;
  let w2 = p2;
  if (w1 === null && w2 === null) w1 = w2 = 0.5;
  else if (w1 === null) w1 = 1 - w2;
  else if (w2 === null) w2 = 1 - w1;
  const sum = w1 + w2;
  if (sum <= 0) return null;
  const alphaScale = Math.min(1, sum);
  w1 /= sum;
  w2 /= sum;
  const conv = SPACES[space];
  const v1 = conv.to(c1).map((x) => x * c1.a);
  const v2 = conv.to(c2).map((x) => x * c2.a);
  const alpha = c1.a * w1 + c2.a * w2;
  if (alpha === 0) return { r: 0, g: 0, b: 0, a: 0 };
  const mixed = v1.map((x, i) => (x * w1 + v2[i] * w2) / alpha);
  return { ...conv.from(mixed), a: alpha * alphaScale };
}

/**
 * Resolves a CSS colour value, following var() references through `lookup(name)`.
 * @param {string} value
 * @param {{ lookup: (name: string) => string | undefined, scheme?: 'light' | 'dark' }} ctx
 * @returns {{ ok: true, color: {r:number,g:number,b:number,a:number} } | { ok: false, reason: string }}
 */
export function resolveColor(value, ctx, seen = new Set()) {
  const v = String(value ?? '').trim();
  if (!v) return { ok: false, reason: 'empty value' };

  const fn = v.match(/^([a-z-]+)\(([\s\S]*)\)$/i);
  if (fn) {
    const name = fn[1].toLowerCase();
    const args = splitTopLevel(fn[2]);
    if (name === 'var') {
      const ref = args[0];
      if (seen.has(ref)) return { ok: false, reason: `circular reference through ${ref}` };
      const raw = ctx.lookup(ref);
      if (raw !== undefined) return resolveColor(raw, ctx, new Set([...seen, ref]));
      if (args.length > 1) return resolveColor(args.slice(1).join(', '), ctx, seen);
      return { ok: false, reason: `${ref} is not defined` };
    }
    if (name === 'light-dark') {
      if (args.length !== 2) return { ok: false, reason: 'light-dark() needs two colours' };
      return resolveColor(ctx.scheme === 'dark' ? args[1] : args[0], ctx, seen);
    }
    if (name === 'color-mix') {
      const space = args[0]?.match(/^in\s+([a-z-]+)/i)?.[1]?.toLowerCase();
      if (!space || !SPACES[space]) return { ok: false, reason: `color-mix() in ${space ?? 'unknown space'} is not supported` };
      if (args.length !== 3) return { ok: false, reason: 'color-mix() needs two colours' };
      const parsePart = (part) => {
        const pct = part.match(/\s(-?[\d.]+)%$/) || part.match(/^(-?[\d.]+)%\s/);
        const colorText = pct ? part.replace(pct[0], ' ').trim() : part;
        return { colorText, weight: pct ? parseFloat(pct[1]) / 100 : null };
      };
      const a = parsePart(args[1]);
      const b = parsePart(args[2]);
      const ca = resolveColor(a.colorText, ctx, seen);
      if (!ca.ok) return ca;
      const cb = resolveColor(b.colorText, ctx, seen);
      if (!cb.ok) return cb;
      const mixed = mixColors(space, ca.color, a.weight, cb.color, b.weight);
      return mixed ? { ok: true, color: mixed } : { ok: false, reason: 'color-mix() weights sum to zero' };
    }
  }

  const color = parseColor(v);
  return color ? { ok: true, color } : { ok: false, reason: `"${v}" is not a resolvable colour` };
}

/** Alpha-composites `top` over `bottom`. */
export function composite(top, bottom) {
  const a = top.a + bottom.a * (1 - top.a);
  if (a === 0) return { r: 0, g: 0, b: 0, a: 0 };
  const mix = (t, b) => (t * top.a + b * bottom.a * (1 - top.a)) / a;
  return { r: mix(top.r, bottom.r), g: mix(top.g, bottom.g), b: mix(top.b, bottom.b), a };
}

export function relativeLuminance({ r, g, b }) {
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

/** WCAG contrast ratio between two opaque colours. */
export function contrastRatio(a, b) {
  const [hi, lo] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

export function toHex({ r, g, b, a = 1 }) {
  const h = (n) => Math.round(clamp(n, 0, 255)).toString(16).padStart(2, '0');
  return `#${h(r)}${h(g)}${h(b)}${a < 1 ? h(a * 255) : ''}`;
}
