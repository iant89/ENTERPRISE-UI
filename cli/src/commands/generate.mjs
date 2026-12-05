/**
 * `eui generate` (aliases: gen, g)
 * Scaffolds components, usage snippets and documentation examples that follow
 * docs/component-conventions.md and pass the repository's typecheck, lint and tests.
 */

import { existsSync, readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { CliError, EXIT, assertOptionsAllowed, parseArgs, renderHelp, suggest, usageError } from '../utils/args.mjs';
import { displayPath, writeFileAtomic } from '../utils/files.mjs';
import {
  findIndexSection,
  findRepoRoot,
  locateComponent,
  parsePropsInterface,
  readCategories,
  readIndexSections,
  readRegistry,
  registryPath,
  toKebabCase,
  toPascalCase,
} from '../utils/repo.mjs';
import { c, heading, out, plural, status, summaryLine, sym, table } from '../utils/ui.mjs';

const ELEMENTS = {
  div: { tag: 'div', element: 'HTMLDivElement', attrs: 'HTMLAttributes', container: true },
  section: { tag: 'section', element: 'HTMLElement', attrs: 'HTMLAttributes', container: true },
  nav: { tag: 'nav', element: 'HTMLElement', attrs: 'HTMLAttributes', container: true },
  span: { tag: 'span', element: 'HTMLSpanElement', attrs: 'HTMLAttributes', container: true },
  button: { tag: 'button', element: 'HTMLButtonElement', attrs: 'ButtonHTMLAttributes', container: false },
  input: { tag: 'input', element: 'HTMLInputElement', attrs: 'InputHTMLAttributes', container: false, void: true },
};

export const OPTIONS = {
  category: { type: 'string', value: 'name', description: 'Docs category (from docs/src/registry.ts)', default: 'Data display' },
  element: { type: 'string', value: 'tag', choices: Object.keys(ELEMENTS), description: 'Root DOM element', default: 'div' },
  controllable: { type: 'boolean', description: 'Add value/defaultValue/onValueChange via useControllableState' },
  localized: { type: 'boolean', description: 'Add an overridable labels prop with English defaults' },
  'with-example': { type: 'boolean', description: 'Also create examples/<slug>/01-basic.tsx' },
  register: { type: 'boolean', description: 'Export from src/index.ts and add a docs/src/registry.ts entry' },
  print: { type: 'boolean', description: 'With --dry-run, print the generated file contents' },
  'dry-run': { type: 'boolean', short: 'n', description: 'Show what would be created without writing' },
  force: { type: 'boolean', description: 'Overwrite existing files' },
  variant: { type: 'string', value: 'mode', choices: ['basic', 'controlled', 'form'], description: 'Snippet style', default: 'basic' },
  format: { type: 'string', short: 'f', value: 'type', choices: ['tsx', 'vscode'], description: 'Snippet output format', default: 'tsx' },
  out: { type: 'string', short: 'o', value: 'file', description: 'Write the snippet to a file' },
  title: { type: 'string', value: 'text', description: 'Example title', default: 'from --name' },
  description: { type: 'string', value: 'text', description: 'Example description' },
  name: { type: 'string', value: 'slug', description: 'Example file suffix after NN-', default: 'basic' },
};

export const SUBCOMMANDS = {
  component: {
    aliases: ['comp', 'c'],
    summary: 'Scaffold a component folder (tsx, CSS module, test, barrel)',
    usage: 'eui generate component <Name> [options]',
    options: ['category', 'element', 'controllable', 'localized', 'with-example', 'register', 'print', 'dry-run', 'force'],
    examples: ['eui gen component StatusBanner --category Feedback --localized --with-example --register', 'eui gen component QuantityField --element input --controllable --dry-run --print'],
  },
  snippet: {
    aliases: ['snip', 's'],
    summary: 'Usage snippet for an existing component, from its Props interface',
    usage: 'eui generate snippet <Component> [options]',
    options: ['variant', 'format', 'out'],
    examples: ['eui gen snippet Button', 'eui gen snippet ComboBox --variant controlled', 'eui gen snippet Button --format vscode -o .vscode/eui.code-snippets'],
  },
  example: {
    aliases: ['ex', 'e'],
    summary: 'Add the next numbered example to examples/<slug>/',
    usage: 'eui generate example <slug> [options]',
    options: ['title', 'description', 'name', 'print', 'dry-run'],
    examples: ['eui gen example button --name compact --title "Compact" --description "Dense toolbars."'],
  },
};

function help(sub) {
  if (sub) {
    const spec = SUBCOMMANDS[sub];
    return renderHelp({
      title: `eui generate ${sub}`,
      summary: spec.summary,
      usage: [spec.usage],
      options: Object.fromEntries(spec.options.map((o) => [o, OPTIONS[o]])),
      examples: spec.examples,
      notes: sub === 'component' ? ['Without a name in a terminal, eui asks for the details interactively.'] : [],
    });
  }
  return renderHelp({
    title: 'eui generate',
    summary: 'Scaffold components, usage snippets and doc examples',
    usage: ['eui generate <component|snippet|example> [options]'],
    sections: [{ title: 'Subcommands', rows: Object.entries(SUBCOMMANDS).map(([n, s]) => [`${n} ${c.dim(`(${s.aliases.join(', ')})`)}`, s.summary]) }],
    examples: Object.values(SUBCOMMANDS).map((s) => s.examples[0]),
    notes: ['Run `eui generate <subcommand> --help` for its options.'],
  });
}

export async function runGenerate(argv) {
  const guess = argv.find((a) => !a.startsWith('-'));
  const guessSub = Object.entries(SUBCOMMANDS).find(([n, s]) => n === guess || s.aliases.includes(guess))?.[0];
  const { positionals, flags } = parseArgs(argv, OPTIONS, guessSub ? `eui generate ${guessSub}` : 'eui generate');
  const [rawSub, ...rest] = positionals;
  const sub = Object.entries(SUBCOMMANDS).find(([n, s]) => n === rawSub || s.aliases.includes(rawSub))?.[0];

  if (!rawSub || (flags.help && !sub)) {
    out(help());
    return EXIT.OK;
  }
  if (!sub) {
    const near = suggest(rawSub, Object.keys(SUBCOMMANDS));
    throw usageError(`Unknown generate target "${rawSub}".`, near ? `Did you mean \`eui generate ${near}\`?` : 'Choose one of: component, snippet, example.');
  }
  if (flags.help) {
    out(help(sub));
    return EXIT.OK;
  }
  assertOptionsAllowed(flags, SUBCOMMANDS[sub].options, `eui generate ${sub}`);
  if (flags.print && !flags['dry-run']) throw usageError('--print only applies together with --dry-run.');
  if (rest.length > 1) throw usageError(`Unexpected argument "${rest[1]}".`, `Usage: ${SUBCOMMANDS[sub].usage}`);

  const root = findRepoRoot(flags.cwd);
  if (sub === 'component') return generateComponent(root, rest[0], flags);
  if (sub === 'snippet') return generateSnippet(root, rest[0], flags);
  return generateExample(root, rest[0], flags);
}

/* ------------------------------------------------------------------------------------------ */
/* Helpers                                                                                      */
/* ------------------------------------------------------------------------------------------ */

/** Single-quoted TypeScript string literal. */
const tsString = (text) =>
  `'${String(text).replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\r?\n/g, '\\n')}'`;

/** Double-quoted JSX attribute string (no escapes exist in JSX attributes, so use an expression when needed). */
const jsxAttr = (text) => (/["{}<>\\]/.test(text) ? `{${tsString(text)}}` : `"${text}"`);

function resolveCategory(root, input) {
  const categories = readCategories(root);
  const found = categories.find((cat) => cat.toLowerCase() === String(input).toLowerCase());
  if (!found) {
    const near = suggest(String(input), categories);
    throw usageError(`Unknown category "${input}".`, `Categories: ${categories.join(', ')}.${near ? ` Did you mean "${near}"?` : ''}`);
  }
  return found;
}

function validateComponentName(input) {
  const pascal = toPascalCase(input ?? '');
  if (!pascal || !/^[A-Z][A-Za-z0-9]*$/.test(pascal)) {
    throw usageError(`Invalid component name "${input}".`, 'Use a PascalCase name that starts with a letter, e.g. StatusBanner or AIHelper.');
  }
  return { pascal, kebab: toKebabCase(pascal) };
}

async function promptComponent(defaults, categories) {
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: Boolean(process.stdout.isTTY) });
  // Read through an async iterator so answers typed or pasted ahead are queued, not dropped.
  const lines = rl[Symbol.asyncIterator]();
  rl.on('SIGINT', () => {
    rl.close();
    out();
    process.exit(130);
  });
  const read = async (prompt) => {
    process.stdout.write(prompt);
    const next = await lines.next();
    if (next.done) throw new CliError('Cancelled.', { exitCode: EXIT.FAIL });
    return next.value.trim();
  };
  const ask = async (question, fallback) => {
    const answer = await read(`${c.cyan('?')} ${question}${fallback !== undefined ? c.dim(` (${fallback})`) : ''} `);
    return answer || fallback;
  };
  const yes = async (question, fallback = false) => {
    const answer = (await read(`${c.cyan('?')} ${question} ${c.dim(fallback ? '(Y/n)' : '(y/N)')} `)).toLowerCase();
    return answer ? ['y', 'yes'].includes(answer) : fallback;
  };
  try {
    out();
    let name;
    for (;;) {
      name = await ask('Component name (PascalCase)');
      try {
        validateComponentName(name);
        break;
      } catch (error) {
        out(`  ${c.red(sym.fail)} ${error.message}`);
      }
    }
    let category;
    for (;;) {
      category = await ask(`Category [${categories.join(', ')}]`, defaults.category);
      if (categories.some((cat) => cat.toLowerCase() === category.toLowerCase())) break;
      out(`  ${c.red(sym.fail)} Choose one of the listed categories.`);
    }
    let element;
    for (;;) {
      element = (await ask(`Root element [${Object.keys(ELEMENTS).join(', ')}]`, defaults.element)).toLowerCase();
      if (ELEMENTS[element]) break;
      out(`  ${c.red(sym.fail)} Choose one of the listed elements.`);
    }
    return {
      name,
      category,
      element,
      controllable: await yes('Controlled value (value/defaultValue/onValueChange)?', defaults.controllable),
      localized: await yes('Overridable labels for localization?', defaults.localized),
      withExample: await yes('Create an example in examples/<slug>/?', true),
      register: await yes('Export from src/index.ts and add a registry entry?', true),
    };
  } finally {
    rl.close();
  }
}

/* ------------------------------------------------------------------------------------------ */
/* component                                                                                    */
/* ------------------------------------------------------------------------------------------ */

async function generateComponent(root, rawName, flags) {
  let opts = {
    name: rawName,
    category: flags.category ?? 'Data display',
    element: flags.element ?? 'div',
    controllable: Boolean(flags.controllable),
    localized: Boolean(flags.localized),
    withExample: Boolean(flags['with-example']),
    register: Boolean(flags.register),
  };
  if (!rawName) {
    if (!process.stdin.isTTY || flags.json) {
      throw usageError('Missing component name.', 'Example: eui gen component StatusBanner');
    }
    opts = await promptComponent(opts, readCategories(root));
  }

  const { pascal, kebab } = validateComponentName(opts.name);
  const category = resolveCategory(root, opts.category);
  const elem = ELEMENTS[opts.element];

  const existing = locateComponent(root, pascal);
  if (existing && existing.slug !== kebab && !flags.force) {
    throw usageError(`A component named ${pascal} already exists in src/${existing.kind}/${existing.slug}.`, 'Choose another name, or pass --force.');
  }

  const compDir = join(root, 'src', 'components', kebab);
  const spec = { pascal, kebab, elem, controllable: opts.controllable, localized: opts.localized };
  const files = [
    { path: join(compDir, `${pascal}.tsx`), content: componentTsx(spec) },
    { path: join(compDir, `${pascal}.module.css`), content: componentCss(spec) },
    { path: join(compDir, `${pascal}.test.tsx`), content: componentTest(spec) },
    { path: join(compDir, 'index.ts'), content: componentBarrel(spec) },
  ];
  if (opts.withExample) {
    files.push({
      path: join(root, 'examples', kebab, '01-basic.tsx'),
      content: exampleTsx({ name: pascal, title: 'Basic', description: `${pascal} with its default settings.`, selfClosing: Boolean(elem.void), label: pascal }),
    });
  }

  const conflicts = files.filter((f) => existsSync(f.path));
  if (conflicts.length && !flags.force && !flags['dry-run']) {
    throw usageError(
      `${plural(conflicts.length, 'file')} already exist:\n${conflicts.map((f) => `  ${displayPath(root, f.path)}`).join('\n')}`,
      'Pass --force to overwrite, or --dry-run to preview.',
    );
  }

  const registrations = [];
  if (opts.register) {
    const indexChange = planIndexExport(root, `export * from './components/${kebab}';`, category);
    if (indexChange) registrations.push(indexChange);
    const registryChange = planRegistryEntry(root, { pascal, kebab, category });
    if (registryChange) registrations.push(registryChange);
  }

  const dryRun = Boolean(flags['dry-run']);
  if (!dryRun) {
    for (const f of files) writeFileAtomic(f.path, f.content);
    for (const r of registrations) writeFileAtomic(r.path, r.content);
  }

  if (flags.json) {
    out(
      JSON.stringify(
        {
          dryRun,
          component: pascal,
          slug: kebab,
          category,
          element: elem.tag,
          files: files.map((f) => ({ path: displayPath(root, f.path), overwritten: conflicts.includes(f) })),
          registered: registrations.map((r) => ({ path: displayPath(root, r.path), change: r.summary })),
        },
        null,
        2,
      ),
    );
    return EXIT.OK;
  }

  heading(dryRun ? 'eui generate component (dry run)' : 'eui generate component', [pascal, `src/components/${kebab}`, category]);
  out(
    table(
      [{}, {}, {}, {}],
      files.map((f) => [
        conflicts.includes(f) ? c.yellow(sym.warn) : c.green('+'),
        displayPath(root, f.path),
        c.dim(plural(f.content.split('\n').length - 1, 'line')),
        conflicts.includes(f) ? c.yellow(dryRun && !flags.force ? 'exists' : 'overwritten') : '',
      ]).concat(registrations.map((r) => [c.cyan('~'), displayPath(root, r.path), c.dim(r.summary), ''])),
      { header: false },
    ),
  );
  out();

  if (dryRun && flags.print) {
    for (const f of files) {
      out(c.bold(displayPath(root, f.path)));
      out(f.content.trimEnd().replace(/^/gm, `  ${c.dim(sym.bar)} `));
      out();
    }
  }

  if (dryRun) {
    out(summaryLine('warn', ['Dry run', `${plural(files.length + registrations.length, 'file')} would change`, 'nothing written']));
  } else {
    out(summaryLine('ok', [`Created ${pascal}`, plural(files.length, 'file'), registrations.length ? 'registered' : '']));
  }
  out();

  if (opts.withExample && !opts.register) {
    status.warn(`The example imports ${pascal} from @enterprise-ui/react, so it compiles once the component is exported (--register).`);
    out();
  }
  const steps = [];
  if (!opts.register) steps.push(`Export it: re-run with ${c.cyan('--register')}, or add ${c.cyan(`export * from './components/${kebab}';`)} to src/index.ts`);
  if (opts.register) steps.push(`Fill in the TODO summary and a11y notes in ${c.cyan('docs/src/registry.ts')}`);
  if (!opts.withExample) steps.push(`Add an example: ${c.cyan(`eui gen example ${kebab}`)}`);
  steps.push(`Check it: ${c.cyan(`eui validate ${kebab}`)}  ${c.dim('then')}  ${c.cyan(`npx vitest run src/components/${kebab}`)}`);
  out(c.bold('Next steps'));
  steps.forEach((s, i) => out(`  ${c.dim(`${i + 1}.`)} ${s}`));
  out();
  return EXIT.OK;
}

function planIndexExport(root, exportLine, category) {
  const path = join(root, 'src', 'index.ts');
  if (!existsSync(path)) return null;
  const text = readFileSync(path, 'utf8');
  if (text.includes(exportLine)) return null;
  const section = findIndexSection(readIndexSections(text), category);
  const lines = text.split('\n');
  let content;
  if (section) {
    lines.splice(section.lastExportLine + 1, 0, exportLine);
    content = lines.join('\n');
  } else {
    content = `${text.trimEnd()}\n\n// ${category}\n${exportLine}\n`;
  }
  return { path, content, summary: section ? `export under // ${section.title}` : `export in a new // ${category} section` };
}

function planRegistryEntry(root, { pascal, kebab, category }) {
  const path = registryPath(root);
  if (!existsSync(path)) return null;
  if (readRegistry(root).some((e) => e.slug === kebab)) return null;
  const text = readFileSync(path, 'utf8');
  const start = text.search(/export\s+const\s+docs\s*:[^=]*=\s*\[/);
  if (start === -1) return null;
  const close = text.indexOf('\n];', start);
  if (close === -1) return null;
  const entry = [
    '  {',
    `    slug: ${tsString(kebab)}, name: ${tsString(pascal)}, category: ${tsString(category)}, components: [${tsString(pascal)}],`,
    `    summary: ${tsString(`TODO: one-sentence summary of ${pascal}.`)},`,
    `    a11y: [${tsString('TODO: document the keyboard model and ARIA semantics.')}],`,
    '  },',
  ].join('\n');
  return { path, content: `${text.slice(0, close)}\n${entry}${text.slice(close)}`, summary: 'docs registry entry' };
}

function componentTsx({ pascal, elem, controllable, localized }) {
  const omit = [];
  if (elem.tag === 'input') omit.push('size');
  if (controllable) omit.push('value', 'defaultValue', ...(elem.tag === 'input' ? ['onChange'] : []));
  const attrs = `${elem.attrs}<${elem.element}>`;
  const base = omit.length ? `Omit<${attrs}, ${omit.map((k) => `'${k}'`).join(' | ')}>` : attrs;
  const hasChildren = !elem.void;

  const reactImports = ['forwardRef', `type ${elem.attrs}`, ...(hasChildren ? ['type ReactNode'] : [])];
  const imports = [
    `import { ${reactImports.join(', ')} } from 'react';`,
    ...(controllable ? [`import { useControllableState } from '../../hooks/useControllableState';`] : []),
    `import { cx } from '../../utilities/cx';`,
    `import styles from './${pascal}.module.css';`,
  ];

  const labels = localized
    ? `
/** Visible and accessible strings, overridable for localization. */
export interface ${pascal}Labels {
  /** Accessible name of the component. @default '${pascal}' */
  label?: string;
}

const DEFAULT_LABELS: Required<${pascal}Labels> = {
  label: '${pascal}',
};
`
    : '';

  const props = [
    `  /** Size of the component. @default 'md' */`,
    `  size?: ${pascal}Size;`,
    `  /** Prevents interaction. @default false */`,
    `  disabled?: boolean;`,
    ...(controllable
      ? [
          `  /** Current value (controlled). */`,
          `  value?: string;`,
          `  /** Initial value when uncontrolled. @default '' */`,
          `  defaultValue?: string;`,
          `  /** Called with the new value when it changes. */`,
          `  onValueChange?: (value: string) => void;`,
        ]
      : []),
    ...(localized ? [`  /** Overrides for the built-in English strings. */`, `  labels?: ${pascal}Labels;`] : []),
    ...(hasChildren ? [`  /** Content of the component. */`, `  children?: ReactNode;`] : []),
  ];

  const params = [
    "size = 'md'",
    'disabled = false',
    ...(controllable ? ['value', "defaultValue = ''", 'onValueChange'] : []),
    ...(localized ? ['labels'] : []),
    'className',
    ...(hasChildren ? ['children'] : []),
    '...rest',
  ];

  const body = [];
  if (controllable) {
    if (elem.tag === 'input') {
      body.push('  const [current, setCurrent] = useControllableState(value, defaultValue, onValueChange);');
    } else {
      body.push('  // Call the setter (second item) from your interaction handlers to update the value.');
      body.push('  const [current] = useControllableState(value, defaultValue, onValueChange);');
    }
  }
  if (localized) body.push('  const text = { ...DEFAULT_LABELS, ...labels };');

  const attributes = [
    'ref={ref}',
    ...(elem.tag === 'button' ? ['type="button"'] : []),
    `className={cx(styles.root, size !== 'md' && styles[size], className)}`,
    ...(elem.tag === 'button' || elem.tag === 'input' ? ['disabled={disabled}'] : ['aria-disabled={disabled || undefined}']),
    ...(localized && elem.container ? [...(['div', 'span'].includes(elem.tag) ? ['role="group"'] : []), 'aria-label={text.label}'] : []),
    ...(localized && elem.tag === 'input' ? ['aria-label={text.label}'] : []),
    ...(localized && elem.tag === 'button' ? ['aria-label={children ? undefined : text.label}'] : []),
    ...(controllable && elem.tag === 'input' ? ['value={current}', 'onChange={(event) => setCurrent(event.target.value)}'] : []),
    ...(controllable && elem.tag !== 'input' ? ['data-value={current}'] : []),
    '{...rest}',
  ];
  const jsx = hasChildren
    ? `    <${elem.tag}\n${attributes.map((a) => `      ${a}`).join('\n')}\n    >\n      {children}\n    </${elem.tag}>`
    : `    <${elem.tag}\n${attributes.map((a) => `      ${a}`).join('\n')}\n    />`;

  return `${imports.join('\n')}

export type ${pascal}Size = 'sm' | 'md' | 'lg';
${labels}
export interface ${pascal}Props extends ${base} {
${props.join('\n')}
}

/** TODO: describe ${pascal} in one sentence. */
export const ${pascal} = forwardRef<${elem.element}, ${pascal}Props>(function ${pascal}(
  { ${params.join(', ')} },
  ref,
) {
${body.length ? `${body.join('\n')}\n` : ''}  return (
${jsx}
  );
});
`;
}

function componentCss({ kebab }) {
  return `/* ${kebab}: --eui-* design tokens only, logical properties for RTL. */
.root {
  display: inline-flex;
  align-items: center;
  gap: var(--eui-space-2);
  min-block-size: var(--eui-control-height);
  padding-block: var(--eui-space-1);
  padding-inline: var(--eui-control-padding-x);
  border: var(--eui-border-width) solid var(--eui-color-border);
  border-radius: var(--eui-radius-sm);
  background: var(--eui-color-surface);
  color: var(--eui-color-text);
  font-family: var(--eui-font-family);
  font-size: var(--eui-font-size-md);
  line-height: var(--eui-line-height-normal);
  transition:
    background-color var(--eui-duration-fast) var(--eui-easing-standard),
    border-color var(--eui-duration-fast) var(--eui-easing-standard);
}

.root:focus-visible {
  outline: var(--eui-focus-width) var(--eui-focus-style) var(--eui-color-focus);
  outline-offset: var(--eui-focus-offset);
}

.root:disabled,
.root[aria-disabled='true'] {
  opacity: var(--eui-disabled-opacity);
  cursor: var(--eui-disabled-cursor);
}

.sm {
  min-block-size: var(--eui-control-height-sm);
  font-size: var(--eui-font-size-sm);
}

.lg {
  min-block-size: var(--eui-control-height-lg);
  font-size: var(--eui-font-size-lg);
}

@media (max-width: 599.98px) {
  .root {
    inline-size: 100%;
  }
}
`;
}

function componentTest({ pascal, elem, controllable, localized }) {
  const isInput = elem.tag === 'input';
  const name = isInput ? ` aria-label="${pascal}"` : '';
  const content = isInput ? '' : 'Content';
  const render = (props = '') =>
    isInput ? `<${pascal}${props}${name} />` : `<${pascal}${props}>${content}</${pascal}>`;

  const tests = [
    `  it('forwards the ref and merges className', () => {
    const ref = createRef<${elem.element}>();
    renderWithTheme(${render(' ref={ref} className="custom"')});
    expect(ref.current).toBeInstanceOf(${elem.element});
    expect(ref.current).toHaveClass('custom');
  });`,
    `  it('passes other props to the root element', () => {
    const ref = createRef<${elem.element}>();
    renderWithTheme(${render(' ref={ref} data-testid="root"')});
    expect(ref.current).toHaveAttribute('data-testid', 'root');
  });`,
  ];
  if (controllable && isInput) {
    tests.push(`  it('reports typed text through onValueChange', async () => {
    const onValueChange = vi.fn();
    const { user, getByRole } = renderWithTheme(<${pascal} aria-label="${pascal}" onValueChange={onValueChange} />);
    await user.type(getByRole('textbox'), 'a');
    expect(onValueChange).toHaveBeenCalledWith('a');
  });`);
  } else if (controllable) {
    tests.push(`  it('starts from defaultValue when uncontrolled', () => {
    const ref = createRef<${elem.element}>();
    renderWithTheme(${render(' ref={ref} defaultValue="initial"')});
    expect(ref.current).toHaveAttribute('data-value', 'initial');
  });`);
  }
  if (localized && !isInput && elem.tag !== 'button') {
    tests.push(`  it('uses overridable labels', () => {
    const ref = createRef<${elem.element}>();
    renderWithTheme(${render(" ref={ref} labels={{ label: 'Etikett' }}")});
    expect(ref.current).toHaveAttribute('aria-label', 'Etikett');
  });`);
  }
  tests.push(`  it('has no axe violations', async () => {
    const { container } = renderWithTheme(${render()});
    expect(await axeViolations(container)).toEqual([]);
  });`);

  const vitestImports = ['describe', 'expect', 'it', ...(controllable && isInput ? ['vi'] : [])];
  return `import { createRef } from 'react';
import { ${vitestImports.join(', ')} } from 'vitest';
import { axeViolations, renderWithTheme } from '../../../tests/utils';
import { ${pascal} } from './${pascal}';

describe('${pascal}', () => {
${tests.join('\n\n')}
});
`;
}

function componentBarrel({ pascal, localized }) {
  const types = [`type ${pascal}Props`, `type ${pascal}Size`, ...(localized ? [`type ${pascal}Labels`] : [])];
  return `export { ${pascal}, ${types.join(', ')} } from './${pascal}';\n`;
}

function exampleTsx({ name, title, description, selfClosing, label }) {
  const fn = `${name}${toPascalCase(title).replace(/^[^A-Za-z]+/, '') || 'Basic'}Example`;
  const usage = selfClosing ? `<${name} aria-label=${jsxAttr(label)} />` : `<${name}>${name} example</${name}>`;
  return `import { ${name} } from '@enterprise-ui/react';

export const title = ${tsString(title)};
export const description = ${tsString(description)};

export default function ${fn}() {
  return ${usage};
}
`;
}

/* ------------------------------------------------------------------------------------------ */
/* example                                                                                      */
/* ------------------------------------------------------------------------------------------ */

function generateExample(root, rawSlug, flags) {
  if (!rawSlug) throw usageError('Missing component.', 'Example: eui gen example button --name compact --title "Compact"');
  const component = locateComponent(root, rawSlug);
  if (!component) {
    throw usageError(`No component matches "${rawSlug}".`, 'Pass a folder name or component name, e.g. button or AIButton.');
  }
  const entry = readRegistry(root).find((e) => e.slug === component.slug || e.components.includes(component.name));
  const slug = entry?.examples ?? entry?.slug ?? component.slug;
  const exDir = join(root, 'examples', slug);

  const numbers = existsSync(exDir)
    ? readdirSync(exDir)
        .map((f) => f.match(/^(\d+)-.*\.tsx$/)?.[1])
        .filter(Boolean)
        .map(Number)
    : [];
  const next = String((numbers.length ? Math.max(...numbers) : 0) + 1).padStart(2, '0');
  const suffix = toKebabCase(flags.name ?? 'basic') || 'basic';
  const title = flags.title ?? suffix.split('-').map((p) => p[0].toUpperCase() + p.slice(1)).join(' ');
  const description = flags.description ?? `${title} ${component.name}.`;

  const source = readFileSync(component.tsxPath, 'utf8');
  const selfClosing = !/\bchildren\b/.test(source);
  const path = join(exDir, `${next}-${suffix}.tsx`);
  const content = exampleTsx({ name: component.name, title, description, selfClosing, label: title });

  const dryRun = Boolean(flags['dry-run']);
  if (!dryRun) writeFileAtomic(path, content);

  if (flags.json) {
    out(JSON.stringify({ dryRun, component: component.name, file: displayPath(root, path), title, description }, null, 2));
    return EXIT.OK;
  }
  heading(dryRun ? 'eui generate example (dry run)' : 'eui generate example', [component.name, `examples/${slug}`]);
  out(table([{}, {}, {}], [[c.green('+'), displayPath(root, path), c.dim(plural(content.split('\n').length - 1, 'line'))]], { header: false }));
  out();
  if (dryRun && flags.print) {
    out(content.trimEnd().replace(/^/gm, `  ${c.dim(sym.bar)} `));
    out();
  }
  out(dryRun ? summaryLine('warn', ['Dry run', 'nothing written']) : summaryLine('ok', [`Created ${displayPath(root, path)}`]));
  out();
  return EXIT.OK;
}

/* ------------------------------------------------------------------------------------------ */
/* snippet                                                                                      */
/* ------------------------------------------------------------------------------------------ */

/** Sample JSX value for a prop: { jsx, vscode } where vscode is the tab-stop placeholder text. */
function sampleValue(prop) {
  const raw = prop.defaultValue?.trim();
  const type = prop.type;
  if (raw !== undefined && raw !== null && raw !== '' && raw !== 'undefined') {
    const str = raw.match(/^(['"`])([\s\S]*)\1$/);
    if (str) return { kind: 'string', text: str[2] };
    if (/^(true|false)$/.test(raw) || /^-?\d*\.?\d+$/.test(raw)) return { kind: 'expr', text: raw };
    if (/^[[{]/.test(raw)) return { kind: 'expr', text: raw };
  }
  if (/\bboolean\b/.test(type)) return { kind: 'expr', text: 'true' };
  if (/^number\b/.test(type)) return { kind: 'expr', text: '0' };
  if (/=>/.test(type)) return { kind: 'expr', text: '() => {}' };
  if (/\[\]$|^Array</.test(type) || /^readonly /.test(type)) return { kind: 'expr', text: '[]' };
  const literal = type.match(/'([^']+)'/);
  if (literal) return { kind: 'string', text: literal[1] };
  if (/\bstring\b|ReactNode/.test(type)) return { kind: 'string', text: prop.name[0].toUpperCase() + prop.name.slice(1) };
  return { kind: 'expr', text: '{}' };
}

const escapeSnippet = (text) => text.replace(/[$}\\]/g, (ch) => `\\${ch}`);

function jsxProp(name, sample) {
  return sample.kind === 'string' ? `${name}=${jsxAttr(sample.text)}` : `${name}={${sample.text}}`;
}

function vscodeProp(name, sample, index) {
  const placeholder = `\${${index}:${escapeSnippet(sample.text)}}`;
  return sample.kind === 'string' ? `${name}="${placeholder}"` : `${name}={${placeholder}}`;
}

/** State type and initial value for a controlled snippet, from the value prop's type. */
function stateFor(valueProp) {
  const type = valueProp.type.replace(/\s*\|\s*undefined/g, '').trim();
  if (/\bnull\b/.test(type)) return { type, initial: 'null' };
  if (/\[\]$|^Array</.test(type)) return { type, initial: '[]' };
  if (type === 'number') return { type, initial: '0' };
  if (type === 'boolean') return { type, initial: 'false' };
  if (type === 'string') return { type, initial: "''" };
  const literal = type.match(/'([^']+)'/);
  if (literal) return { type, initial: `'${literal[1]}'` };
  return { type, initial: 'undefined' };
}

function generateSnippet(root, query, flags) {
  if (!query) throw usageError('Missing component name.', 'Example: eui gen snippet Button');
  const found = locateComponent(root, query);
  if (!found) {
    throw usageError(`No component matches "${query}".`, 'Pass a component or folder name, e.g. Button, combo-box or QuantityInput.');
  }
  const source = readFileSync(found.tsxPath, 'utf8');
  const { interfaceName, extendsClause, props } = parsePropsInterface(source, found.name);
  found.extendsClause = extendsClause;
  const variant = flags.variant ?? 'basic';
  const format = flags.format ?? 'tsx';

  const COLLECTIONS = ['options', 'items', 'columns', 'data', 'nodes', 'rows', 'steps', 'tabs'];
  const required = props.filter((p) => !p.optional && p.name !== 'children');
  const collections = props.filter((p) => p.optional && COLLECTIONS.includes(p.name)).slice(0, 1);
  // Showcase string props (variant, size, …) at their defaults; restating boolean defaults adds nothing.
  const showcased = props
    .filter((p) => p.optional && p.defaultValue && !['children', 'className'].includes(p.name) && /^(['"`]).*\1$/.test(p.defaultValue))
    .slice(0, 3);
  const childrenProp = props.find((p) => p.name === 'children');
  const inputLike = /\b(Input|Select|Textarea)HTMLAttributes\b|\bFieldProps\b/.test(extendsClause);
  const takesChildren =
    (childrenProp && !childrenProp.optional) ||
    (collections.length === 0 &&
    (childrenProp ? /ReactNode|string/.test(childrenProp.type) && !inputLike : !inputLike && /\{\s*children\s*\}/.test(source)));
  const valueProp = props.find((p) => p.name === 'value');
  const changeProp = props.find((p) => p.name === 'onValueChange') ?? props.find((p) => p.name === 'onChange');

  if (variant === 'controlled' && !valueProp) {
    throw usageError(`${found.name} has no value prop, so it has no controlled form.`, `Use --variant basic${props.some((p) => p.name === 'open') ? ' (it has open/onOpenChange)' : ''}.`);
  }

  const chosen = variant === 'controlled' ? [...required, ...collections] : [...required, ...collections, ...showcased];
  const unique = chosen.filter((p, i) => chosen.findIndex((q) => q.name === p.name) === i && !(variant === 'controlled' && ['value', changeProp?.name].includes(p.name)));

  const lines = unique.map((p) => jsxProp(p.name, sampleValue(p)));
  let body;
  let imports = [found.name];
  let pre = '';
  if (variant === 'controlled') {
    const state = stateFor(valueProp);
    pre = `  const [value, setValue] = useState<${state.type}>(${state.initial});\n\n`;
    lines.unshift('value={value}');
    if (changeProp) lines.push(`${changeProp.name}={setValue}`);
  }
  // Field controls (props extending FieldProps) take their label directly; others are wrapped in FormField.
  const ownLabel = /\bFieldProps\b/.test(found.extendsClause ?? '') || props.some((p) => p.name === 'label');
  if (variant === 'form' && ownLabel) lines.unshift(`label="${found.name}"`);
  else if (variant === 'form') imports = ['FormField', found.name];
  const element = (indent) => {
    const pad = ' '.repeat(indent);
    const attrs = lines.length ? `\n${lines.map((l) => `${pad}  ${l}`).join('\n')}\n${pad}` : '';
    return takesChildren
      ? `${pad}<${found.name}${attrs}>\n${pad}  ${found.name}\n${pad}</${found.name}>`
      : `${pad}<${found.name}${attrs || ' '}/>`;
  };
  if (variant === 'form' && !ownLabel) {
    body = `    <FormField label="${found.name}">\n${element(6)}\n    </FormField>`;
  } else {
    body = element(4);
  }
  const reactImport = variant === 'controlled' ? `import { useState } from 'react';\n` : '';
  const tsx = `${reactImport}import { ${imports.join(', ')} } from '@enterprise-ui/react';

export function ${found.name}${variant === 'controlled' ? 'Controlled' : variant === 'form' ? 'Field' : ''}Example() {
${pre}  return (
${body}
  );
}
`;

  let output = tsx;
  if (format === 'vscode') {
    const stops = unique.map((p, i) => `  ${vscodeProp(p.name, sampleValue(p), i + 1)}`);
    const bodyLines = takesChildren
      ? [`<${found.name}`, ...stops, `>`, `  $0`, `</${found.name}>`]
      : [`<${found.name}`, ...stops, `  $0`, `/>`];
    output = `${JSON.stringify(
      {
        [`Enterprise UI: ${found.name}`]: {
          scope: 'typescriptreact,javascriptreact',
          prefix: `eui-${found.slug === toKebabCase(found.name) ? found.slug : toKebabCase(found.name)}`,
          body: bodyLines,
          description: `@enterprise-ui/react ${found.name}`,
        },
      },
      null,
      2,
    )}\n`;
  } else if (flags.json) {
    output = `${JSON.stringify(
      {
        component: found.name,
        source: displayPath(root, found.tsxPath),
        interface: interfaceName,
        variant,
        props: props.map(({ name, type, optional, defaultValue, description }) => ({ name, type, optional, defaultValue, description })),
        snippet: tsx,
      },
      null,
      2,
    )}\n`;
  }

  if (flags.out) {
    const path = resolve(flags.out);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, output, 'utf8');
    status.ok(`Wrote ${format === 'vscode' ? 'VS Code snippet' : 'snippet'} for ${c.bold(found.name)} to ${c.cyan(flags.out)}`);
  } else {
    process.stdout.write(output);
  }
  return EXIT.OK;
}
