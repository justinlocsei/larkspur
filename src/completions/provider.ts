import { visibleCommands } from '../commands/data.ts';
import type { Command, CommandTree } from '../commands/types.ts';
import { OperationalError } from '../errors.ts';
import { quoteIfNeeded } from '../shells.ts';
import { formatList } from '../text.ts';
import type { Config, Context, Metadata } from '../types.ts';
import { sortEntries } from '../utils.ts';
import type { ScriptLines } from './scripts.ts';
import { formatScript } from './scripts.ts';
import type { SupportedShell } from './shells.ts';
import { getShellMetadata } from './shells.ts';

export type { Command, CommandHandler } from '../commands/types.ts';
export {
  choicesForFlag,
  flagToSetter,
  getFlagForms,
  isScalarFlag,
  isSimpleScalarFlag
} from '../flags/data.ts';
export { useSharedFlags } from '../flags/shared.ts';
export type { Flags } from '../flags/types.ts';
export type { FunctionType, NameGenerator } from './fns.ts';

export type { CommandTree, ScriptLines, SupportedShell };

/**
 * A generic completion function
 */
export type CompletionFunction = {
  lines: ScriptLines;
  name: string;
};

/**
 * A shell completion script
 */
export type CompletionScript<T = ScriptLines> = {
  entryPoint: string;
  script: T;
};

/**
 * The CLI for which to generate completions
 */
export type CompletionSource = {
  commands: CommandTree;
  context: Context;
};

/**
 * Options for a completion provider
 */
export type ProviderOptions = {
  absolute?: boolean;
};

export abstract class CompletionProvider {
  protected cli: Metadata;
  protected commands: CommandTree;
  protected config: Config;
  protected context: Context;
  protected options: ProviderOptions;

  /**
   * Create a generator for completions of a CLI's commands
   */
  constructor(
    cli: CompletionSource,
    options: ProviderOptions = {}
  ) {
    const { commands, context } = cli;

    this.context = context;
    this.cli = context.meta;
    this.commands = commands;
    this.config = context.config;
    this.options = options;
  }

  /**
   * Build a completion script
   */
  buildScript(): CompletionScript<string> {
    const { entryPoint, script } = this.provideScript();

    return {
      entryPoint,
      script: formatScript(script)
    };
  }

  /**
   * Provide the lines of the completion script for the shell
   */
  abstract provideScript(): CompletionScript;

  /**
   * Build installation instructions for the shell
   */
  abstract buildInstallationInstructions(): string;

  /**
   * Provide the name of the current shell
   */
  protected abstract provideShell(): SupportedShell;

  /**
   * List profile paths for the current shell
   */
  protected listProfiles(): string {
    return formatList(getShellMetadata(this.provideShell()).profiles, 'or');
  }

  /**
   * Build the command to generate a completion script
   */
  protected generateCommand(): string {
    const { group } = this.config.completions;

    return `${
      quoteIfNeeded(this.invoker())
    } ${group} generate --shell ${this.provideShell()}`;
  }

  /**
   * The executable used to invoke CLI commands
   */
  protected invoker(): string {
    const { entryFile } = this.context;

    if (!this.options.absolute) {
      return this.cli.name;
    } else if (!entryFile) {
      throw new OperationalError(
        'An entry file must provided to use an absolute path to the CLI'
      );
    }

    return entryFile;
  }

  /**
   * List visible commands in a tree, sorted by name
   */
  protected visibleCommandEntries(tree: CommandTree): [string, Command][] {
    return sortEntries(visibleCommands(tree));
  }
}

/**
 * A generic completion provider's class
 */
export type CompletionProviderClass = {
  new(
    cli: CompletionSource,
    options?: ProviderOptions
  ): CompletionProvider;
};
