// biome-ignore-all lint/suspicious/noTemplateCurlyInString: used for completion scripts

import type { ScalarFlag } from '../../flags/types.ts';
import { quote } from '../../shells.ts';
import {
  compact,
  drain,
  peek,
  requireMapKey,
  requireProperty
} from '../../utils.ts';
import { encodeFlagPath } from '../custom.ts';
import { scalarValueCompletion } from '../data.ts';
import type { NameGenerator } from '../fns.ts';
import type {
  Command,
  CommandHandler,
  CommandTree,
  CompletionFunction,
  CompletionScript,
  CompletionSource,
  Flags,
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
 * Generated completions
 */
type Completions = {
  children?: Completions[];
  entry: CompletionFunction;
  helpers?: CompletionFunction[];
};

/**
 * A mapping of flag names to encoded flag paths
 */
type CustomCompletions = Partial<Record<string, string>>;

/**
 * A stack frame used when building completions
 */
type Frame = {
  commands: CommandTree;
  key: string;
  levels: string[];
  visited: boolean;
};

export class BashCompletionProvider extends CompletionProvider {
  private fns: NameGenerator;

  /**
   * Create a generator for bash function names
   */
  static createNameGenerator(cliName: string): NameGenerator {
    const sanitize = (text: string): string =>
      text
        .toLowerCase()
        .replace(/[^a-z0-9_]/g, ' ')
        .trim()
        .replace(/\s+/g, '_');

    return (type, levels = []) =>
      ['', sanitize(cliName), type, ...levels.map(sanitize)].join('__');
  }

  constructor(cli: CompletionSource, options?: ProviderOptions) {
    super(cli, options);
    this.fns = BashCompletionProvider.createNameGenerator(this.cli.name);
  }

  /**
   * Provide bash completions
   */
  provideScript(): CompletionScript {
    const completions = this.completeCommands(this.commands);
    const fn = this.createEntryPoint(completions.entry);

    return {
      entryPoint: fn.entry.name,
      script: [
        ...this.renderCompletions(fn, completions),
        '',
        `complete -F ${fn.entry.name} ${quote(this.cli.name)}`
      ]
    };
  }

  /**
   * Recommend an eval-based installation
   */
  buildInstallationInstructions(): string {
    const profile = this.listProfiles();

    const preamble = this.options.absolute
      ? `Add this line to your bash profile (${profile}):`
      : `Ensure that ${this.cli.name} is available on your PATH, then add this line to your bash profile (${profile}):`;

    return `
${preamble}

  eval "$(${this.generateCommand()})"

To use these completions, reload your profile or start a new shell.`.trim();
  }

  /**
   * Provide the current shell
   */
  protected provideShell(): SupportedShell {
    return 'bash';
  }

  /**
   * Render command completions
   */
  private renderCompletions(...completions: Completions[]): ScriptLines {
    const fns: CompletionFunction[] = [];

    const stack = [...completions].reverse();

    for (const completion of drain(stack)) {
      const { children = [], helpers = [] } = completion;

      fns.push(completion.entry, ...helpers);

      for (const child of children.toReversed()) {
        stack.push(child);
      }
    }

    return fns.flatMap((fn, index) => {
      const rendered = [`${fn.name}() {`, fn.lines, '}'];

      if (index) {
        rendered.unshift('');
      }

      return rendered;
    });
  }

  /**
   * Create the top-level functions that provide completion
   */
  private createEntryPoint(completer: CompletionFunction): Completions {
    const entry = this.defineFunction(
      'entry',
      [],
      [
        'COMPREPLY=()',
        '',
        'local current="${COMP_WORDS[COMP_CWORD]}"',
        'local previous="${COMP_WORDS[COMP_CWORD-1]}"',
        '',
        'local current_key_value=(${current/=/ })',
        'local current_value="${current_key_value[1]}"',
        '',
        `${completer.name} 1 "$previous" "$current" "$current_value"`
      ]
    );

    const completeWords = this.defineFunction(
      'words',
      [],
      [
        'local complete_on=${@: -1}',
        '',
        'if [[ $# -lt 2 ]]; then',
        ['COMPREPLY=()'],
        'elif [[ $# -eq 2 ]]; then',
        [
          'local words=$1',
          'COMPREPLY=($(compgen -W "$words" -- "$complete_on"))'
        ],
        'else',
        [
          'local -a words=("${@:1:$#-1}")',
          'local word',
          'COMPREPLY=()',
          'for word in "${words[@]}"; do',
          [
            'if [[ "$word" == "$complete_on"* ]]; then',
            ['COMPREPLY+=("$word")'],
            'fi'
          ],
          'done'
        ],
        'fi'
      ]
    );

    const completeFn = this.defineFunction(
      'user_fn',
      [],
      [
        'local flag_path=$1',
        'local complete_on=$2',
        'local value',
        'COMPREPLY=()',
        `while IFS= read -r value; do`,
        [
          'if [[ "$value" == "$complete_on"* ]]; then',
          ['COMPREPLY+=("$value")'],
          'fi'
        ],
        `done < <(${quote(this.cli.name)} ${
          quote(this.config.completions.group)
        } provide --flag "$flag_path" --current "$complete_on" --shell bash)`
      ]
    );

    const completeFiles = this.defineFunction(
      'files',
      [],
      [
        'local complete_on=${@: -1}',
        'COMPREPLY=($(compgen -f -- "$complete_on"))'
      ]
    );

    return {
      entry,
      helpers: [completeFn, completeFiles, completeWords]
    };
  }

  /**
   * Define a completion function
   */
  private defineFunction(
    type: FunctionType,
    levels: string[],
    lines: ScriptLines
  ): CompletionFunction {
    return {
      lines,
      name: this.fns(type, levels)
    };
  }

  /**
   * Produce an invocation of a completion function
   */
  private complete(
    type: FunctionType,
    inputs: string[],
    variable: string
  ): string {
    return [
      this.fns(type),
      ...inputs.map(i => quote(i)),
      `"${variable}"`
    ].join(' ');
  }

  /**
   * Invoke the user completion provider for a flag path
   */
  private completeWithFunction(
    flagPath: string,
    variable: string
  ): string {
    return this.complete('user_fn', [flagPath], variable);
  }

  /**
   * Produce a compgen command to match a set of words against a variable
   */
  private completeWords(words: string[], variable: string): string {
    return this.complete('words', words, variable);
  }

  /**
   * Define a completion function for a set of commands
   */
  private completeCommands(commands: CommandTree): Completions {
    const built = new Map<string, Completions>();
    const stack: Frame[] = [{ commands, key: '0', levels: [], visited: false }];

    for (const frame of peek(stack)) {
      const { commands, key, levels } = frame;

      const entries = this.visibleCommandEntries(commands);
      const commandNames = entries.map(([name]) => name);

      if (!frame.visited) {
        frame.visited = true;

        for (
          const [i, [name, command]] of [...entries.entries()].toReversed()
        ) {
          if (command.type === 'group') {
            stack.push({
              commands: command.subcommands,
              key: `${key}.${i}`,
              levels: [...levels, name],
              visited: false
            });
          }
        }

        continue;
      }

      stack.pop();

      const subcommandCases: string[] = [];
      const subcommandCompletions: Completions[] = [];

      for (const [name, command] of entries) {
        const completions = command.type === 'group'
          ? requireMapKey(built, `${key}.${commandNames.indexOf(name)}`)
          : this.completeCommand(command, [...levels, name]);

        subcommandCases.push(this.subcommandCase(name, completions, command));
        subcommandCompletions.push(completions);
      }

      built.set(
        key,
        {
          children: subcommandCompletions,
          entry: this.defineCommandGroupFunction(
            levels,
            commandNames,
            subcommandCases
          )
        }
      );
    }

    return requireMapKey(built, '0');
  }

  /**
   * Produce a case branch for completing a subcommand
   */
  private subcommandCase(
    name: string,
    completions: Completions,
    command: Command
  ): string {
    return `${name}) ${completions.entry.name} ${
      command.type === 'group' ? '$next ' : ''
    }"$2" "$3" "$4" ;;`;
  }

  /**
   * Define the completion function for a command group
   */
  private defineCommandGroupFunction(
    levels: string[],
    commandNames: string[],
    subcommandCases: string[]
  ): CompletionFunction {
    const flags = useSharedFlags(
      this.context,
      levels.length === 0 ? 'root' : 'global'
    );

    const setters = Object.entries(flags).flatMap(([n, f]) =>
      getFlagForms(n, f).map(flagToSetter)
    );

    return this.defineFunction('command', levels, [
      'local index=$1',
      'local next=$((index+1))',
      'local word="${COMP_WORDS[index]}"',
      '',
      'if [[ $index -eq $COMP_CWORD ]]; then',
      [
        'case "$word" in',
        compact([
          setters.length > 0
          && `--*) ${this.completeWords(setters.sort(), '$word')} ;;`,
          `*) ${this.completeWords(commandNames, '$word')} ;;`
        ]),
        'esac'
      ],
      'else',
      ['case "$word" in', [...subcommandCases, '*) COMPREPLY=() ;;'], 'esac'],
      'fi'
    ]);
  }

  /**
   * Define completion functions for a command handler
   */
  private completeCommand(
    command: CommandHandler,
    levels: string[]
  ): Completions {
    const flags: Flags = {
      ...command.flags,
      ...useSharedFlags(this.context, 'global')
    };

    const setters = Object.entries(flags).flatMap(([n, f]) =>
      getFlagForms(n, f).map(flagToSetter)
    );

    const customCompletions = Object.entries(flags).reduce(
      (previous: CustomCompletions, [name, flag]) => {
        if (isSimpleScalarFlag(flag) && flag.completion) {
          previous[name] = encodeFlagPath(levels, name);
        }

        return previous;
      },
      {}
    );

    const entry = this.defineFunction('command', levels, [
      'case "$2" in',
      [
        ...this.completeScalarSetters(flags, '=*', '$3', customCompletions),
        '*)',
        [
          'case "$1" in',
          [
            ...this.completeScalarSetters(flags, '', '$2', customCompletions),
            `*) ${this.completeWords(setters.sort(), '$2')} ;;`
          ],
          'esac',
          ';;'
        ]
      ],
      'esac'
    ]);

    return { entry };
  }

  /**
   * Create case branches for completing a scalar's setters
   */
  private completeScalarSetters(
    flags: Flags,
    suffix: string,
    completeOn: string,
    customCompletions: CustomCompletions
  ): string[] {
    const completeWith = (flag: ScalarFlag, name: string) => {
      const comp = scalarValueCompletion(flag);

      switch (comp.type) {
        case 'custom':
          return this.completeWithFunction(
            requireProperty(customCompletions, name),
            completeOn
          );
        case 'choice':
          return this.completeWords(
            [...comp.choices].sort().map(String),
            completeOn
          );
        case 'files':
          return this.complete('files', [], completeOn);
        case 'none':
          return this.completeWords([], completeOn);
      }
    };

    return Object.entries(flags)
      .reduce((previous: string[], [name, flag]) => {
        if (!isScalarFlag(flag)) {
          return previous;
        }

        const forms = getFlagForms(name, flag)
          .sort()
          .map(f => flagToSetter(f) + suffix)
          .join('|');

        previous.push(`${forms}) ${completeWith(flag, name)} ;;`);

        return previous;
      }, [])
      .sort();
  }
}
