import { assert, describe, it } from 'vitest';

import type { ParsingResult } from '../commands/parsing.ts';
import { parseCommand } from '../commands/parsing.ts';
import type { EntryPoint } from '../commands/types.ts';
import { OperationalError } from '../errors.ts';
import C from '../factory.ts';
import { createTestContext, description, ensure, handler } from '../tests.ts';
import {
  defineCompletionCommands,
  withCompletionCommands
} from './commands.ts';
import { listShells } from './shells.ts';

const context = createTestContext();

function runCompletionCommand(args: string[]): ParsingResult {
  return parseCommand(['completions', ...args], {
    completions: defineCompletionCommands()
  }, context);
}

describe('defineCompletionCommands', () => {
  it('returns a command group', () => {
    const completions = defineCompletionCommands();

    assert(completions.type === 'group');
    assert.isNotEmpty(completions.subcommands);
  });

  describe('generate', () => {
    for (const shell of listShells()) {
      it(`generates a completion script for ${shell.name}`, async () => {
        const parsed = runCompletionCommand([
          'generate',
          '--shell',
          shell.name
        ]);

        assert(parsed.type === 'command', 'command not parsed');
        const run = await parsed.run(createTestContext());

        assert(run.type === 'success', 'command failed');
        assert.include(run.output, shell.signature);
      });
    }

    it('rejects unsupported shells', () => {
      const parsed = runCompletionCommand(['generate', '--shell', 'ksh']);

      assert(parsed.type === 'error', 'invalid shell was allowed');
      assert.include(parsed.message, '--shell');
    });
  });

  describe('install', () => {
    it('shows installation instructions', async () => {
      const parsed = runCompletionCommand(['install', '--shell', 'bash']);

      assert(parsed.type === 'command', 'command not parsed');
      const run = await parsed.run(createTestContext());

      assert(run.type === 'success', 'command failed');
      assert.include(run.output, '--shell bash');
    });

    it('supports absolute executable paths in installation instructions', async () => {
      const parsed = runCompletionCommand([
        'install',
        '--absolute',
        '--shell',
        'bash'
      ]);

      assert(parsed.type === 'command', 'command not parsed');

      const run = await parsed.run(
        createTestContext({ entryFile: '/bin/test-cli' })
      );

      assert(run.type === 'success', 'command failed');
      assert.isDefined(run.output);
      assert.match(run.output, /\/[^ \t]+ completions generate --shell bash/);
    });

    it('rejects --absolute without an entry file', async () => {
      const parsed = runCompletionCommand([
        'install',
        '--absolute',
        '--shell',
        'bash'
      ]);

      assert(parsed.type === 'command', 'command not parsed');
      const run = await parsed.run(createTestContext());

      assert(run.type === 'failure', 'command succeeded');
      assert.instanceOf(run.error, OperationalError);
    });

    it('requires a shell', () => {
      const parsed = runCompletionCommand(['install']);

      assert(parsed.type === 'error', 'missing shell was allowed');
      assert.include(parsed.message, 'shell');
    });
  });

  describe('provide', () => {
    it('returns values from a user completion', async () => {
      const parsed = parseCommand([
        'completions',
        'provide',
        '--flag',
        'command:value',
        '--current',
        'alfa',
        '--shell',
        'bash'
      ], {
        command: C(
          description,
          {
            value: C.flag('string', description, {
              completion: ({ current }) => [`${current}-one`]
            })
          },
          handler
        ),
        completions: defineCompletionCommands()
      }, context);

      assert(parsed.type === 'command', 'command not parsed');
      const run = await parsed.run(context);

      assert(run.type === 'success', 'command failed');
      assert.equal(run.output, 'alfa-one\n');
    });

    it('returns an empty value when the flag cannot be resolved', async () => {
      const parsed = runCompletionCommand([
        'provide',
        '--flag',
        'missing:value',
        '--shell',
        'bash'
      ]);

      assert(parsed.type === 'command', 'command not parsed');
      const run = await parsed.run(createTestContext());

      assert(run.type === 'success', 'command failed');
      assert.equal(run.output, '');
    });
  });
});

describe('withCompletionCommands', () => {
  it('adds completion commands to the entry point', () => {
    const original: EntryPoint = {};

    const updated = withCompletionCommands(
      original,
      createTestContext({ completions: { group: 'completions' } })
    );

    assert.isDefined(updated.completions);
    assert.equal(updated.completions.type, 'group');

    assert.isEmpty(original);
  });

  it('preserves the entry point if completions are not enabled', () => {
    const entry = withCompletionCommands(
      {},
      createTestContext({ completions: false })
    );

    assert.isEmpty(entry);
  });

  it('throws an error if the completion group already exists', () => {
    ensure.throws(
      () =>
        withCompletionCommands(
          { testing: defineCompletionCommands() },
          createTestContext({ completions: { group: 'testing' } })
        ),
      'testing'
    );
  });
});
