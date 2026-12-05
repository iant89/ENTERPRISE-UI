# `@enterprise-ui/cli` (`eui`)

A zero-dependency Node.js CLI for this repository. It scaffolds components, snippets and examples that pass the repository's typecheck, lint and tests; validates components against [`docs/component-conventions.md`](../docs/component-conventions.md); and lists, changes, exports and WCAG-checks `--eui-*` design tokens.

```text
$ eui tokens set --eui-color-primary "#0057b8" --theme light --dry-run

eui tokens set  ·  --eui-color-primary  ·  light

  src/themes/light.css
  6 │     /* Brand */
  7 │ -   --eui-color-primary: #0a6ed1;
  7 │ +   --eui-color-primary: #0057b8;
  8 │     --eui-color-primary-hover: #0854a0;

✔ Contrast: 378 pairs across 7 themes, no regressions

⚠ Dry run  ·  1 file would change  ·  nothing written
```

## Getting started

Requires Node.js 18.17 or later. From the repository root:

```bash
npm run eui -- info                # run without installing
cd cli && npm link && eui --help   # or put `eui` on your PATH
```

`eui` finds the repository by walking up from the working directory; `--cwd <path>` points it elsewhere.

## Commands

| Command | Purpose |
| :--- | :--- |
| `eui generate` (`gen`, `g`) | Scaffold a component, a usage snippet or a documentation example |
| `eui validate` (`check`) | Check component folders against the conventions; `--fix` repairs the mechanical issues |
| `eui tokens` (`token`, `t`) | `list`, `get`, `set`, `add`, `contrast` and `export` design tokens |
| `eui info` | Repository inventory and health (conventions and contrast) |
| `eui completion <shell>` | Completion for bash, zsh, fish and PowerShell |

Every command has `--help`. Global options: `--cwd <path>`, `--json` (machine-readable output on stdout), `--no-color` (`NO_COLOR` and `FORCE_COLOR` are honoured too). Unknown options are errors, with a suggestion: a typo such as `--dryrun` never turns a preview into a write.

### `eui generate`

```bash
eui gen component StatusBanner --category Feedback --controllable --localized --with-example --register
eui gen component QuantityField --element input --controllable --dry-run --print
eui gen snippet ComboBox --variant controlled
eui gen snippet Button --format vscode -o .vscode/eui.code-snippets
eui gen example button --name compact --title "Compact" --description "Dense toolbars."
```

`component` creates `<Name>.tsx`, `<Name>.module.css`, `<Name>.test.tsx` and `index.ts` in `src/components/<slug>/`:

- a named `forwardRef` function, `cx(styles.root, …, className)` and `...rest` on the root element;
- a `<Name>Props` interface extending the root element's attributes, with JSDoc and `@default` on every prop;
- `--controllable`: `value` / `defaultValue` / `onValueChange` through `useControllableState`;
- `--localized`: a `labels` prop with English defaults, used as the accessible name;
- CSS using only `--eui-*` tokens, logical properties, `:focus-visible` focus tokens and the `599.98px` breakpoint;
- tests with `renderWithTheme` (ref, className, prop passthrough, value and label behaviour) and `axeViolations`.

`--with-example` adds `examples/<slug>/01-basic.tsx`. `--register` exports the folder from `src/index.ts` under the matching category comment and adds a `docs/src/registry.ts` entry with TODO summary and accessibility notes. Names keep their capitalisation (`AIHelper` → `src/components/ai-helper/AIHelper.tsx`), categories are checked against the registry's `Category` type, and existing components are never overwritten without `--force`. Run without a name in a terminal to be asked for each option.

`snippet` reads the component's `<Name>Props` interface: required props, the first collection prop (`options`, `items`, …) and string props at their documented defaults. `--variant controlled` types the state from the `value` prop (`useState<string | null>(null)` for `ComboBox`); `--variant form` uses the component's own `label` for field controls and wraps others in `FormField`. `--format vscode` writes a VS Code snippet with tab stops.

`example` adds the next numbered file to the component's examples folder (the registry's `examples` field is honoured) and imports the component under its real export name.

### `eui validate`

```bash
eui validate                            # all of src/components
eui validate button dialog --strict     # exit 1 on warnings too
eui validate --kind all --summary       # components, layouts and patterns
eui validate --rule css/rtl-logical-props --fix --dry-run
eui validate --severity error --json
```

| Rule | Severity | Checks |
| :--- | :--- | :--- |
| `layout/component-file` | error | The folder has a component `.tsx` named after it |
| `layout/barrel` | error | `index.ts` exists and re-exports the component file |
| `layout/root-export` | warning | The folder is re-exported from `src/index.ts` (fixable) |
| `react/props-interface` | error | Exports a `<Name>Props` interface or type |
| `react/props-jsdoc` | warning | Every declared prop has a JSDoc description |
| `react/forward-ref` | warning | Named `forwardRef` function; portal-only and generic components are exempt |
| `react/class-merge` | warning | `className` merged with `cx(...)`, not concatenated by hand |
| `react/rest-spread` | warning | Remaining props are spread onto an element |
| `css/hardcoded-color` | error | No hex, `rgb()` or `hsl()` literals outside `var()` fallbacks |
| `css/unknown-token` | error | Every `var(--eui-*)` is defined in tokens, themes, `src/styles` or the component |
| `css/rtl-logical-props` | warning | No physical `left`/`right` properties (padding, margin, border, text-align and float are fixable) |
| `a11y/axe-test` | warning | Some test file renders the component and runs `axeViolations(...)` |
| `docs/example-exists` | warning | The examples folder exists and one example exports `title` and `description` |
| `docs/registry-entry` | warning | The component is documented in `docs/src/registry.ts` |

Suppress one finding with `/* eui-ignore css/hardcoded-color */` on (or alone on the line above) a CSS line, or `// eui-ignore react/forward-ref` in a component file. Configure the repository in `eui.config.json` at its root:

```json
{
  "validate": {
    "rules": { "react/props-jsdoc": "error", "css/rtl-logical-props": "off" },
    "ignore": { "css/hardcoded-color": ["avatar"] },
    "portalOnly": ["my-overlay"],
    "internal": ["my-helper"]
  }
}
```

### `eui tokens`

Targets: `--theme foundation` (`src/tokens/tokens.css`, the default for `list`, `set` and `add`), `--theme <name>` (`src/themes/<name>.css`) or `--theme all`. Themes are discovered from `src/themes/*.css`. Token names may be written with or without the `--eui-` prefix.

```bash
eui tokens list --group space
eui tokens list --theme all --search primary
eui tokens get --eui-duration-fast                         # every declaration, with its scope
eui tokens set --eui-color-primary "#0057b8" --theme light --dry-run
eui tokens set --eui-space-1 -4px
eui tokens set --eui-control-height 1.75rem --scope compact
eui tokens add --eui-radius-xl 12px --section Radii
eui tokens add --eui-color-brand-accent "#5d36ff" --theme all
eui tokens contrast --theme all --verbose
eui tokens export --format dtcg --theme light --out tokens/light.tokens.json
eui tokens export --format ts --theme dark --resolve > tokens.ts
```

- **Scopes.** Declarations are classified by the blocks that contain them: `root`, `compact` (`[data-eui-density='compact']`), `reduced-motion` (`prefers-reduced-motion` and `[data-eui-motion='reduced']`) or `conditional` (other at-rules). `set` edits `--scope root` unless told otherwise; `export` uses root values only.
- **Safe edits.** Values are spliced into the exact declaration (no regex replacement, so `$1` is written literally) and checked first: `;`, `{`, `}`, comments, newlines and unbalanced brackets or quotes are rejected. Files are written atomically.
- **Contrast gate.** `set` evaluates every theme before and after the change and blocks only the regressions it introduces: pre-existing problems are reported but never block an unrelated edit. `--dry-run` exits 1 when the real run would be blocked; `--force` writes anyway; `--no-contrast-check` skips the check. Edits that cannot affect colours (foundation, non-colour tokens) skip it automatically.
- **Colours.** Contrast understands `#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa`, `rgb()`/`hsl()` in comma and space syntax, named colours, `var()` with fallbacks, `light-dark()` (by the theme's `color-scheme`) and `color-mix()` in `srgb`, `srgb-linear` or `oklab`. Translucent colours are composited before measuring. Themes inherit from `light.css`, as they do in the cascade.
- **Pairs.** The pairs live in [`scripts/contrast-pairs.mjs`](../scripts/contrast-pairs.mjs), shared with `scripts/contrast.mjs`, so the CLI and the repository check cannot drift apart.
- **Export formats.** `json`, `css`, `scss`, `ts` and `dtcg`. `--resolve` replaces `var()` references with final values. DTCG output follows the 2025.10 format: `var(--eui-x)` becomes an alias such as `{color.primary}`, and colours, dimensions, durations, cubic-bezier easings, font families and shadows use structured values. CSS values with no DTCG equivalent keep their text in `$extensions["com.enterprise-ui"].css` and are listed on stderr.

### `eui completion`

```bash
eui completion bash > ~/.local/share/bash-completion/completions/eui
eui completion zsh > "${fpath[1]}/_eui"      # then restart zsh
eui completion fish > ~/.config/fish/completions/eui.fish
eui completion powershell >> $PROFILE
```

Completion covers commands, subcommands and options (from the same specs the parser uses), option values such as themes, categories and rules, `--eui-*` token names and component folders. It needs `eui` on the `PATH` (`npm link`).

## Exit codes and CI

| Code | Meaning |
| :--- | :--- |
| `0` | Success |
| `1` | A check failed (validation errors, `--strict` warnings, contrast problems, a blocked `tokens set`) or an unexpected error |
| `2` | Invalid usage (unknown command or option, bad value, missing repository) |

```yaml
- run: npm run eui -- validate --severity error
- run: npm run eui -- tokens contrast
```

Reports go to stdout and errors to stderr; colour is detected per stream, so redirected output stays plain. Set `DEBUG=1` for stack traces and `EUI_ASCII=1` for ASCII-only symbols.

## Development

```text
bin/eui.mjs                 Entry point: global options, command dispatch, error handling
src/utils/args.mjs          Option parser (per-command specs, suggestions) and help rendering
src/utils/ui.mjs            Colour and symbol detection, tables, diffs, status and summary lines
src/utils/css.mjs           CSS scanner: declarations with scopes and offsets, comments, value checks
src/utils/color.mjs         CSS colour parsing and resolution, compositing, WCAG contrast
src/utils/contrast.mjs      Theme contrast evaluation and before/after regression diff
src/utils/dtcg.mjs          W3C DTCG conversion
src/utils/repo.mjs          Repository layout: themes, token layers, components, props, registry, index.ts
src/commands/*.mjs          generate, validate, tokens, info, completion
tests/*.test.mjs            node:test suites
```

```bash
npm run test:cli            # from the repository root
```

`tests/unit.test.mjs` covers the parser and utilities; `tests/cli.test.mjs` runs the CLI against the repository and against temporary copies for commands that write. `tests/generated-code.test.mjs` generates a component with every generator option and runs the repository's TypeScript, ESLint and Vitest (including axe) over the result. It is skipped until `npm ci` has been run.
