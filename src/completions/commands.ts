import type { CommandGroup, EntryPoint } from '../commands/types.ts';
import { OperationalError } from '../errors.ts';
import C from '../factory.ts';
import type { Context } from '../types.ts';
import {
  buildInstallationInstructions,
  buildShellCompletions
} from './build.ts';
import { provideCompletions } from './custom.ts';
import { SUPPORTED_SHELLS } from './shells.ts';

/**
 * Define a command group to manage completions
 */
export function defineCompletionCommands(): CommandGroup {
  return C.group('Manage shell completions', {
    generate: C(
      'Generate a completion script',
      {
        shell: C.flag('choice', 'A supported shell', {
          choices: SUPPORTED_SHELLS,
          required: true
        })
      },
      async ({ shell }, { commands, context }) =>
        buildShellCompletions(shell, { commands, context })
    ),

    install: C(
      'Show installation instructions',
      {
        absolute: C.flag(
          'boolean',
          'Use the absolute path to the executable'
        ),
        shell: C.flag('choice', 'A supported shell', {
          choices: SUPPORTED_SHELLS,
          required: true
        })
      },
      async ({ absolute, shell }, { commands, context }) =>
        buildInstallationInstructions(
          shell,
          { commands, context },
          { absolute }
        )
    ),

    provide: C({
      description: 'Provide values for a custom flag completion',
      flags: {
        current: C.flag('string', 'The current value'),
        flag: C.flag('string', 'The encoded flag path', { required: true }),
        shell: C.flag('choice', 'A supported shell', {
          choices: SUPPORTED_SHELLS,
          required: true
        })
      },
      handler: async ({ current, flag }, { commands, context }) =>
        await provideCompletions(
          { commands, context },
          { current, flag }
        ),
      hidden: true
    })
  });
}

/**
 * Add completion commands to a CLI entry point
 */
export function withCompletionCommands(
  entry: EntryPoint,
  { config: { completions } }: Context
): EntryPoint {
  const { group } = completions;

  if (!completions.enabled) {
    return entry;
  } else if (group in entry) {
    throw new OperationalError(
      `Completions would conflict with an existing command: ${group}`
    );
  }

  return {
    ...entry,
    [group]: defineCompletionCommands()
  };
}
