/**
 * `eui completion <bash|zsh|fish|powershell>` prints a completion script.
 *
 * The scripts are thin: they call the hidden `eui __complete <words...> =<current>` command,
 * which answers from the same option specs the commands parse with (so completion cannot drift
 * from the real options) and from the repository (theme names, token names, component folders).
 * Candidates are printed one per line as `value<TAB>description`.
 */

import { EXIT, GLOBAL_OPTIONS, parseArgs, renderHelp, suggest, usageError } from '../utils/args.mjs';
import { COMPONENT_KINDS, discoverThemes, findRepoRoot, foundationPath, listComponentDirs, readCategories, readTokens, themePath } from '../utils/repo.mjs';
import { out } from '../utils/ui.mjs';

const SHELLS = ['bash', 'zsh', 'fish', 'powershell'];

const INSTALL = {
  bash: 'eui completion bash > ~/.local/share/bash-completion/completions/eui',
  zsh: 'eui completion zsh > "${fpath[1]}/_eui"   # then restart zsh',
  fish: 'eui completion fish > ~/.config/fish/completions/eui.fish',
  powershell: 'eui completion powershell >> $PROFILE',
};

export async function runCompletion(argv) {
  const { positionals, flags } = parseArgs(argv, {}, 'eui completion');
  if (flags.help || positionals.length === 0) {
    out(
      renderHelp({
        title: 'eui completion',
        summary: 'Shell completion for commands, options, themes, tokens and components',
        usage: ['eui completion <bash|zsh|fish|powershell>'],
        sections: [{ title: 'Install', rows: SHELLS.map((s) => [s, INSTALL[s]]) }],
      }),
    );
    return EXIT.OK;
  }
  const shell = positionals[0].toLowerCase() === 'pwsh' ? 'powershell' : positionals[0].toLowerCase();
  if (!SHELLS.includes(shell)) {
    const guess = suggest(shell, SHELLS);
    throw usageError(`Unsupported shell "${positionals[0]}".`, `Choose one of: ${SHELLS.join(', ')}.${guess ? ` Did you mean ${guess}?` : ''}`);
  }
  out(SCRIPTS[shell].trim());
  return EXIT.OK;
}

/* ------------------------------------------------------------------------------------------ */
/* Candidate engine                                                                             */
/* ------------------------------------------------------------------------------------------ */

async function commandSpecs() {
  const [generate, validate, tokens, info] = await Promise.all([
    import('./generate.mjs'),
    import('./validate.mjs'),
    import('./tokens.mjs'),
    import('./info.mjs'),
  ]);
  return {
    generate: { aliases: ['gen', 'g'], description: 'Scaffold components, snippets and examples', options: generate.OPTIONS, subcommands: generate.SUBCOMMANDS },
    validate: { aliases: ['check'], description: 'Check components against the conventions', options: validate.OPTIONS },
    tokens: { aliases: ['token', 't'], description: 'Manage --eui-* design tokens', options: tokens.OPTIONS, subcommands: tokens.SUBCOMMANDS },
    info: { aliases: [], description: 'Repository inventory and health', options: info.OPTIONS },
    completion: { aliases: ['completions'], description: 'Shell completion scripts', options: {} },
  };
}

function repoData(cwd) {
  try {
    const root = findRepoRoot(cwd);
    return {
      themes: () => discoverThemes(root),
      tokens: () => {
        const names = new Set(readTokens(foundationPath(root)).map((d) => d.name));
        for (const t of discoverThemes(root)) for (const d of readTokens(themePath(root, t))) names.add(d.name);
        return [...names].sort();
      },
      components: () => [...new Set(COMPONENT_KINDS.flatMap((k) => listComponentDirs(root, k)))].sort(),
      categories: () => readCategories(root),
    };
  } catch {
    return null;
  }
}

const line = (value, description = '') => (description ? `${value}\t${description}` : value);

/** Candidates for `eui <words...> <current>`. */
export async function completeWords(words, current) {
  const specs = await commandSpecs();
  const cwdIndex = words.indexOf('--cwd');
  const repo = repoData(cwdIndex !== -1 ? words[cwdIndex + 1] : undefined);
  const prev = words[words.length - 1];
  const [cmdWord, ...rest] = words;

  if (!cmdWord) {
    if (current.startsWith('-')) return ['--help\tShow help', '--version\tPrint the version'];
    return Object.entries(specs).map(([name, s]) => line(name, s.description));
  }
  const cmdName = Object.entries(specs).find(([name, s]) => name === cmdWord || s.aliases.includes(cmdWord))?.[0];
  if (!cmdName) return [];
  const spec = specs[cmdName];

  const positionals = rest.filter((w, i) => !w.startsWith('-') || w.startsWith('--eui-') ? !(i > 0 && isValueOption(rest[i - 1], spec)) : false);
  const subName = spec.subcommands
    ? Object.entries(spec.subcommands).find(([name, s]) => name === positionals[0] || s.aliases?.includes(positionals[0]))?.[0]
    : null;
  const allowed = subName ? spec.subcommands[subName].options : Object.keys(spec.options);
  const optionSpec = { ...GLOBAL_OPTIONS, ...Object.fromEntries(allowed.map((o) => [o, spec.options[o]])) };

  // Value of the previous option.
  if (prev?.startsWith('-') && !prev.startsWith('--eui-')) {
    const optName = prev.startsWith('--') ? prev.slice(2) : Object.entries(optionSpec).find(([, o]) => o.short === prev.slice(1))?.[0];
    const option = optionSpec[optName];
    if (option?.type === 'string') {
      if (option.choices) return option.choices;
      if (optName === 'theme') return repo ? ['foundation', ...repo.themes(), 'all'] : [];
      if (optName === 'category') return repo ? repo.categories() : [];
      if (optName === 'rule') return Object.keys((await import('./validate.mjs')).RULES);
      return []; // Paths and free text: the shell falls back to file completion.
    }
  }

  if (current.startsWith('--eui-')) return repo ? repo.tokens() : [];
  if (current.startsWith('-')) {
    return Object.entries(optionSpec)
      .filter(([, o]) => !o.hidden)
      .map(([name, o]) => line(`--${name}`, o.description));
  }

  if (spec.subcommands && !subName) {
    return Object.entries(spec.subcommands).map(([name, s]) => line(name, s.summary));
  }
  const argIndex = positionals.length - (subName ? 1 : 0);
  if (cmdName === 'completion' && argIndex === 0) return SHELLS;
  if (cmdName === 'validate') return repo ? repo.components() : [];
  if (cmdName === 'generate' && ['snippet', 'example'].includes(subName) && argIndex === 0) return repo ? repo.components() : [];
  if (cmdName === 'tokens' && ['get', 'set', 'add'].includes(subName) && argIndex === 0) return repo ? repo.tokens() : [];
  return [];
}

function isValueOption(word, spec) {
  if (!word?.startsWith('-') || word.startsWith('--eui-') || word.includes('=')) return false;
  const all = { ...GLOBAL_OPTIONS, ...spec.options };
  const name = word.startsWith('--') ? word.slice(2) : Object.entries(all).find(([, o]) => o.short === word.slice(1))?.[0];
  return all[name]?.type === 'string';
}

/** Hidden command: `eui __complete <words...> =<current>`. */
export async function runCompleteQuery(argv) {
  const last = argv[argv.length - 1] ?? '=';
  const current = last.startsWith('=') ? last.slice(1) : last;
  const words = argv.slice(0, -1);
  try {
    const candidates = await completeWords(words, current);
    const matching = candidates.filter((c) => c.split('\t')[0].startsWith(current));
    if (matching.length) process.stdout.write(`${matching.join('\n')}\n`);
  } catch {
    // Completion must never print errors into the user's prompt.
  }
  return EXIT.OK;
}

/* ------------------------------------------------------------------------------------------ */
/* Shell scripts                                                                                */
/* ------------------------------------------------------------------------------------------ */

const SCRIPTS = {
  bash: `
# eui bash completion. Install: eui completion bash > ~/.local/share/bash-completion/completions/eui
_eui_completions() {
  local cur="\${COMP_WORDS[COMP_CWORD]}" line
  local -a words=("\${COMP_WORDS[@]:1:COMP_CWORD-1}") candidates=()
  while IFS= read -r line; do
    [[ -n "$line" ]] && candidates+=("\${line%%$'\\t'*}")
  done < <(eui __complete "\${words[@]}" "=$cur" 2>/dev/null)
  if (( \${#candidates[@]} )); then
    COMPREPLY=("\${candidates[@]}")
  else
    COMPREPLY=($(compgen -f -- "$cur"))
  fi
}
complete -o filenames -F _eui_completions eui
`,

  zsh: `
#compdef eui
# eui zsh completion. Install: eui completion zsh > "\${fpath[1]}/_eui", then restart zsh.
_eui() {
  local -a described
  local line name desc
  for line in "\${(@f)$(eui __complete "\${(@)words[2,CURRENT-1]}" "=\${words[CURRENT]}" 2>/dev/null)}"; do
    [[ -z "$line" ]] && continue
    name="\${line%%$'\\t'*}"
    desc=""
    [[ "$line" == *$'\\t'* ]] && desc="\${line#*$'\\t'}"
    described+=("\${name//:/\\\\:}\${desc:+:$desc}")
  done
  if (( \${#described} )); then
    _describe -t eui-values 'eui' described
  else
    _files
  fi
}
if [[ "\${funcstack[1]}" == "_eui" ]]; then
  _eui "$@"
else
  compdef _eui eui
fi
`,

  fish: `
# eui fish completion. Install: eui completion fish > ~/.config/fish/completions/eui.fish
function __eui_complete
    set -l words (commandline -opc)
    eui __complete $words[2..-1] "="(commandline -ct) 2>/dev/null
end
complete -c eui -f -a '(__eui_complete)'
complete -c eui -l cwd -r -a '(__fish_complete_directories)'
complete -c eui -s o -l out -r -F
`,

  powershell: `
# eui PowerShell completion. Install: eui completion powershell >> $PROFILE
Register-ArgumentCompleter -Native -CommandName eui -ScriptBlock {
  param($wordToComplete, $commandAst, $cursorPosition)
  $words = @($commandAst.CommandElements | Select-Object -Skip 1 | Where-Object { $_.Extent.EndOffset -le $cursorPosition } | ForEach-Object { $_.ToString() })
  if ($wordToComplete -ne '' -and $words.Count -gt 0) { $words = @($words | Select-Object -SkipLast 1) }
  $results = @(eui __complete @words "=$wordToComplete" 2>$null)
  if ($results.Count -eq 0) { return }
  foreach ($line in $results) {
    $parts = $line -split "\`t", 2
    $tip = if ($parts.Count -gt 1 -and $parts[1]) { $parts[1] } else { $parts[0] }
    [System.Management.Automation.CompletionResult]::new($parts[0], $parts[0], 'ParameterValue', $tip)
  }
}
`,
};
