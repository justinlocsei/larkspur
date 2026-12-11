// biome-ignore-all lint/suspicious/noTemplateCurlyInString: used for completion scripts

import type { Flag, Flags, ScalarFlag } from '../../flags/types.ts';
import { quote } from '../../shells.ts';
import { formatDescription } from '../../text.ts';
import { compact, peek, sortEntries, transformValues } from '../../utils.ts';
import { encodeFlagPath } from '../custom.ts';
import { scalarValueCompletion } from '../data.ts';
import type { NameGenerator } from '../fns.ts';
import type {
  CommandHandler,
  CommandTree,
  CompletionFunction,
  CompletionScript,
  CompletionSource,
  FunctionType,
  ProviderOptions,
  ScriptLines,
  SupportedShell
} from '../provider.ts';
import {
  CompletionProvider,
  flagToSetter,
  getFlagForms,
  isScalarFlag,
  isSimpleScalarFlag,
  useSharedFlags
} from '../provider.ts';

/**
 * A stack frame used when building command completions
 */
type CommandFrame = {
  commands: CommandTree;
  levels: string[];
  visited: boolean;
};

export class ZshCompletionProvider extends CompletionProvider {
  private fns: NameGenerator;

  /**
   * Create a generator for zsh function names
   */
  static createNameGenerator(cliName: string): NameGenerator {
    return (type, levels = []) =>
      (type === 'entry' && levels.length === 0)
        ? `_${cliName}`
        : [`_${cliName}`, type, ...levels].join('__');
  }

  constructor(cli: CompletionSource, options?: ProviderOptions) {
    super(cli, options);
    this.fns = ZshCompletionProvider.createNameGenerator(this.cli.name);
  }

  provideScript(): CompletionScript {
    const entry = this.defineFunction(
      'entry',
      [],
      this.renderTreeCompletions(this.commands)
    );

    return {
      entryPoint: entry.name,
      script: [
        `#compdef ${quote(this.cli.name)}`,
        `compdef ${entry.name} ${quote(this.cli.name)}`,
        '',
        ...this.buildCommandCompletions(this.commands).flatMap(
          f => ['', ...f.lines]
        ),
        '',
        ...entry.lines,
        '',
        'if (( $# )); then',
        [`${entry.name} "$@"`],
        'fi'
      ]
    };
  }

  /**
   * Show source and fpath installation instructions
   */
  buildInstallationInstructions(): string {
    const generate = this.generateCommand();
    const fpath = `~/.zsh/completions`;
    const profile = this.listProfiles();

    const preamble = this.options.absolute
      ? `Add the following to your zsh profile (${profile}):`
      : `Ensure that ${this.cli.name} is available on your PATH, then add the following to your zsh profile (${profile}):`;

    return `
${preamble}

  autoload -Uz compinit
  compinit

  source <(${generate})

Completions will be generated each time you start an interactive shell.

To install a static completion file for fpath autoloading instead, save
the generated script and refresh it when the CLI changes:

  mkdir -p ${fpath}
  ${generate} > ${fpath}/_${this.cli.name}

Then add this line before loading compinit:

  fpath=(${fpath} $fpath)`.trim();
  }

  /**
   * Provide the current shell
   */
  protected provideShell(): SupportedShell {
    return 'zsh';
  }

  /**
   * Build a helper function for a user completion flag
   */
  private buildUserFunction(
    flagName: string,
    levels: string[]
  ): CompletionFunction {
    const choices = [
      'choices=("${(@f)$(',
      quote(this.cli.name),
      quote(this.config.completions.group),
      'provide --flag',
      quote(encodeFlagPath(levels, flagName)),
      '--current "$current" --shell zsh )}")'
    ].join(' ');

    return this.defineFunction(
      'user_fn',
      [...levels, flagName],
      [
        'local current="${words[CURRENT]#*=}"',
        'local -a choices',
        choices,
        "_describe 'value' choices"
      ]
    );
  }

  /**
   * Produce completion functions for all commands in a tree
   */
  private buildCommandCompletions(commands: CommandTree): CompletionFunction[] {
    const functions: CompletionFunction[] = [];
    const stack: CommandFrame[] = [{ commands, levels: [], visited: false }];

    for (const frame of peek(stack)) {
      const { commands: tree, levels } = frame;
      const entries = this.visibleCommandEntries(tree);

      if (!frame.visited) {
        frame.visited = true;

        for (const [name, command] of entries.toReversed()) {
          if (command.type === 'group') {
            stack.push({
              commands: command.subcommands,
              levels: [...levels, name],
              visited: false
            });
          }
        }

        continue;
      }

      stack.pop();

      for (const [name, command] of entries) {
        const path = [...levels, name];

        if (command.type === 'handler' && command.flags) {
          for (const [flagName, flag] of sortEntries(command.flags)) {
            if (isSimpleScalarFlag(flag) && flag.completion) {
              functions.push(this.buildUserFunction(flagName, path));
            }
          }
        }

        const body = command.type === 'group'
          ? this.renderTreeCompletions(command.subcommands, path)
          : this.renderHandlerCompletions(command, path);

        functions.push(this.defineFunction('command', path, body));
      }
    }

    return functions;
  }

  /**
   * Render a completion function for a command tree
   */
  private renderTreeCompletions(
    tree: CommandTree,
    levels: string[] = []
  ): ScriptLines {
    const wordIndex = levels.length + 2; // Skip the CLI name in zsh's one-based arrays
    const entries = this.visibleCommandEntries(tree);

    const commandNames = entries
      .map(([name, c]) => `${name}:${formatDescription(c.description)}`)
      .map(v => quote(v))
      .join(' ');

    const sharedFlags = useSharedFlags(
      this.context,
      levels.length === 0 ? 'root' : 'global'
    );

    const cases = entries.map(([name]) =>
      [
        `${quote(name)})`,
        this.fns('command', [...levels, name]),
        ';;'
      ].join(' ')
    );

    return [
      `if [[ "$words[${wordIndex}]" == --* ]]; then`,
      [
        `local -a flag_names=(${this.listFlags(sharedFlags)})`,
        "_describe 'option' flag_names"
      ],
      'else',
      [
        `case "$words[${wordIndex}]" in`,
        cases,
        '*)',
        [
          `local -a command_names=(${commandNames})`,
          "_describe 'command' command_names"
        ],
        ';;',
        'esac'
      ],
      'fi'
    ];
  }

  /**
   * Render a completion function for a command handler
   */
  private renderHandlerCompletions(
    command: CommandHandler,
    levels: string[]
  ): ScriptLines {
    const flags: Flags = {
      ...useSharedFlags(this.context, 'global'),
      ...(command.flags || {})
    };

    const specs = sortEntries(flags).flatMap(([name, flag]) =>
      this.renderFlagSpecs(name, flag, levels)
    );

    const flagNames = this.listFlags(flags);
    const patterns = this.partitionSetterPatterns(flags);

    const flagOrValue = compact([
      '[[ "$words[CURRENT]" == --*=* ]]',
      patterns.scalar && `[[ "$words[CURRENT-1]" == ${patterns.scalar} ]]`,
      patterns.boolean
      && `{ [[ "$words[CURRENT]" == --* ]] && [[ "$words[CURRENT]" != ${patterns.boolean} ]]; }`
    ]);

    return [
      `if ${flagOrValue.join(' || ')}; then`,
      [
        '_arguments \\',
        [...specs, '*: :->args'].map((spec, index, all) =>
          `${quote(spec)}${index < all.length - 1 ? ' \\' : ''}`
        )
      ],
      'else',
      [
        `local -a flag_names=(${flagNames})`,
        "_describe 'option' flag_names"
      ],
      'fi'
    ];
  }

  /**
   * Format flags as a combination of a setter and description
   */
  private listFlags(flags: Flags): string {
    return sortEntries(flags)
      .flatMap(([name, flag]) =>
        getFlagForms(name, flag).map(f =>
          `${flagToSetter(f)}:${formatDescription(flag.description)}`
        )
      )
      .map(v => quote(v))
      .join(' ');
  }

  /**
   * Create grouped setter patterns for scalar and boolean flags
   */
  private partitionSetterPatterns(flags: Flags) {
    const setters = sortEntries(flags).reduce<
      Record<'boolean' | 'scalar', string[]>
    >(
      (previous, [name, flag]) => {
        const setters = getFlagForms(name, flag).map(flagToSetter);
        previous[isScalarFlag(flag) ? 'scalar' : 'boolean'].push(...setters);

        return previous;
      },
      { boolean: [], scalar: [] }
    );

    return transformValues(
      setters,
      vs => vs.length > 0 ? `(${vs.join('|')})` : undefined
    );
  }

  /**
   * Define completion specs for a named flag
   */
  private renderFlagSpecs(
    name: string,
    flag: Flag,
    levels: string[]
  ): string[] {
    const suffix = isScalarFlag(flag)
      ? this.renderValueSpec(name, flag, levels)
      : '';

    const description = `[${this.escapeArguments(flag.description)}]`;

    return getFlagForms(name, flag)
      .map(flagToSetter)
      .map(f =>
        isScalarFlag(flag)
          ? `${flag.repeatable ? '*' : ''}${f}=${description}${suffix}`
          : `${f}${description}`
      );
  }

  /**
   * Define a spec for a flag's value
   */
  private renderValueSpec(
    name: string,
    flag: ScalarFlag,
    levels: string[]
  ): string {
    const value = `:${flag.type}:`;
    const comp = scalarValueCompletion(flag);

    switch (comp.type) {
      case 'custom':
        return `${value}${this.fns('user_fn', [...levels, name])}`;
      case 'choice':
        return `${value}(${comp.choices.map(v => quote(String(v))).join(' ')})`;
      case 'files':
        return `${value}_files`;
      case 'none':
        return `${value}_nothing`;
    }
  }

  /**
   * Define a completion function
   */
  private defineFunction(
    type: FunctionType,
    levels: string[],
    body: ScriptLines
  ): CompletionFunction {
    const name = this.fns(type, levels);

    return {
      lines: [`${name}() {`, body, '}'],
      name
    };
  }

  /**
   * Escape text passed to _arguments
   */
  private escapeArguments(text: string): string {
    return formatDescription(text)
      .replace(/\\/g, '\\\\')
      .replace(/\]/g, '\\]')
      .replace(/\[/g, '\\[');
  }
}
