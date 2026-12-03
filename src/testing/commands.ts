import type { LoggingHandlers } from '../cli.ts';
import { run } from '../cli.ts';
import type { Command } from '../commands/types.ts';

import { formatWithOptions } from 'node:util';

/**
 * The result of testing a command
 */
type TestedCommand = {
  error?: Error;
  stderr: string;
  stdout: string;
};

/**
 * Test a command
 */
export async function testCommand(
  command: Command,
  args: string[] = [],
  {
    cliName = 'test-cli',
    commandName = 'test'
  }: {
    cliName?: string;
    commandName?: string;
  } = {}
): Promise<TestedCommand> {
  let error: Error | undefined;
  let stdout = '';
  let stderr = '';

  const logging: LoggingHandlers = {
    error: m => stderr += `${m}\n`,
    info: m => stdout += `${m}\n`
  };

  const restoreConsole = captureConsole(logging);

  try {
    await run(
      { [commandName]: command },
      {
        completions: { enabled: false },
        explore: { enabled: false },
        name: cliName
      },
      {
        args: [
          process.execPath,
          cliName,
          commandName,
          ...args
        ],
        logging,
        onError: cause => {
          error = cause;
        }
      }
    );
  } finally {
    restoreConsole();
  }

  return {
    error,
    stderr,
    stdout
  };
}

/**
 * Capture the console methods used for CLI output
 *
 * @returns A function to restore the original console methods
 */
function captureConsole(handlers: LoggingHandlers): () => void {
  const methods = {
    debug: handlers.info,
    error: handlers.error,
    info: handlers.info,
    log: handlers.info,
    warn: handlers.error
  } as const;

  type Method = (...args: unknown[]) => void;
  type MethodName = keyof typeof methods;

  const original = new Map<MethodName, Method>();
  const target = console as unknown as Record<MethodName, Method>;

  for (const name of Object.keys(methods) as MethodName[]) {
    original.set(name, target[name]);

    target[name] = (...args) => {
      methods[name](formatWithOptions({ colors: false }, ...args));
    };
  }

  return () => {
    for (const [name, method] of original) {
      target[name] = method;
    }
  };
}
