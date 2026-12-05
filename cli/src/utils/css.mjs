/**
 * Small CSS scanner for design-token files.
 *
 * Tracks nesting with a block stack (so a `:root` selector nested inside
 * `@media (prefers-reduced-motion)` is still classified as reduced-motion), records exact
 * source offsets for every custom-property declaration (edits splice by offset rather than
 * regex replacement), and keeps comments with their nesting depth for section lookups.
 */

/**
 * @typedef {{ name: string, value: string, line: number, scope: string, context: string[],
 *   start: number, end: number, valueStart: number, valueEnd: number, depth: number }} CssDeclaration
 * @typedef {{ text: string, line: number, start: number, end: number, depth: number, scope: string, ownLine: boolean }} CssComment
 * @typedef {{ prelude: string, open: number, close: number, depth: number, scope: string }} CssBlock
 */

/** Classifies a block chain into a token scope. */
export function scopeOf(context) {
  const joined = context.join(' ').toLowerCase();
  if (joined.includes('prefers-reduced-motion') || /data-eui-motion\s*=\s*['"]?reduced/.test(joined)) return 'reduced-motion';
  if (/data-eui-density\s*=\s*['"]?compact/.test(joined)) return 'compact';
  if (context.some((p) => p.trim().startsWith('@'))) return 'conditional';
  return 'root';
}

const normalisePrelude = (text) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' ').trim();

/**
 * Parses CSS text into declarations, comments and blocks.
 * @returns {{ declarations: CssDeclaration[], comments: CssComment[], blocks: CssBlock[] }}
 */
export function parseCss(text) {
  const declarations = [];
  const comments = [];
  const blocks = [];
  const stack = [];
  let statementStart = 0;
  const lineStarts = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === '\n') lineStarts.push(i + 1);
  const lineAt = (offset) => {
    let lo = 0;
    let hi = lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (lineStarts[mid] <= offset) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };

  const finishStatement = (endOffset) => {
    const raw = text.slice(statementStart, endOffset);
    const match = raw.match(/^(\s*)(--[A-Za-z0-9_-]+)(\s*:\s*)/);
    if (match && stack.length > 0) {
      const nameStart = statementStart + match[1].length;
      const valueStart = statementStart + match[0].length;
      let valueEnd = endOffset;
      while (valueEnd > valueStart && /\s/.test(text[valueEnd - 1])) valueEnd--;
      const context = stack.map((b) => b.prelude);
      declarations.push({
        name: match[2],
        value: text.slice(valueStart, valueEnd).trim(),
        line: lineAt(nameStart),
        scope: scopeOf(context),
        context,
        start: nameStart,
        end: endOffset,
        valueStart,
        valueEnd,
        depth: stack.length,
      });
    }
  };

  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '/' && text[i + 1] === '*') {
      const close = text.indexOf('*/', i + 2);
      const end = close === -1 ? text.length : close + 2;
      const context = stack.map((b) => b.prelude);
      comments.push({
        text: text
          .slice(i + 2, close === -1 ? text.length : close)
          .split('\n')
          .map((l) => l.replace(/^\s*\*?\s?/, ''))
          .join(' ')
          .trim(),
        line: lineAt(i),
        start: i,
        end,
        depth: stack.length,
        scope: scopeOf(context),
        ownLine: text.slice(text.lastIndexOf('\n', i - 1) + 1, i).trim() === '',
      });
      // A comment before any statement text does not belong to the next statement.
      if (text.slice(statementStart, i).trim() === '') statementStart = end;
      i = end;
      continue;
    }
    if (ch === '"' || ch === "'") {
      let j = i + 1;
      while (j < text.length && text[j] !== ch) j += text[j] === '\\' ? 2 : 1;
      i = j + 1;
      continue;
    }
    if (ch === '(') {
      // Skip balanced parentheses so `;` or `{` inside url(...) or similar does not split statements.
      let depth = 1;
      let j = i + 1;
      while (j < text.length && depth > 0) {
        if (text[j] === '(') depth++;
        else if (text[j] === ')') depth--;
        else if (text[j] === '"' || text[j] === "'") {
          const q = text[j];
          j++;
          while (j < text.length && text[j] !== q) j += text[j] === '\\' ? 2 : 1;
        }
        j++;
      }
      i = j;
      continue;
    }
    if (ch === '{') {
      const prelude = normalisePrelude(text.slice(statementStart, i));
      const block = { prelude, open: i, close: -1, depth: stack.length + 1, scope: 'root' };
      stack.push(block);
      block.scope = scopeOf(stack.map((b) => b.prelude));
      blocks.push(block);
      statementStart = i + 1;
    } else if (ch === ';') {
      finishStatement(i);
      statementStart = i + 1;
    } else if (ch === '}') {
      finishStatement(i);
      const block = stack.pop();
      if (block) block.close = i;
      statementStart = i + 1;
    }
    i++;
  }
  return { declarations, comments, blocks };
}

/** Rejects values that would break out of a declaration or leave unbalanced syntax. */
export function validateCssValue(value) {
  const trimmed = String(value ?? '').trim();
  if (!trimmed) return 'Value is empty.';
  if (/[\r\n]/.test(trimmed)) return 'Value must be on a single line.';
  if (/\/\*|\*\//.test(trimmed)) return 'Value must not contain comments.';
  let depth = 0;
  let quote = null;
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (quote) {
      if (ch === '\\') i++;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '(') depth++;
    else if (ch === ')' && --depth < 0) return 'Value has an unmatched ")".';
    else if (ch === ';' || ch === '{' || ch === '}') return `Value must not contain "${ch}".`;
  }
  if (quote) return 'Value has an unterminated string.';
  if (depth !== 0) return 'Value has an unmatched "(".';
  return null;
}

/** Leading whitespace of the line containing `offset`. */
export function indentationAt(text, offset) {
  const lineStart = text.lastIndexOf('\n', offset - 1) + 1;
  return text.slice(lineStart).match(/^[ \t]*/)[0];
}
