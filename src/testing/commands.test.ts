import { assert, describe, it } from 'vitest';

import { OperationalError } from '../errors.ts';
import C from '../factory.ts';
import { description, handler } from '../tests.ts';
import { testCommand } from './commands.ts';

describe('testCommand', () => {
  it('tests a command', async () => {
    const result = await testCommand(
      C(description, async () => {
        console.log('@log', 1);
        console.warn('@warning');

        return '@return';
      })
    );

    assert.isUndefined(result.error);
    assert.equal(result.stdout, '@log 1\n@return\n');
    assert.equal(result.stderr, '@warning\n');
  });

  it('does not enable explore or completions built-in commands', async () => {
    const group = C.group(description, {
      work: C(description, handler)
    });

    const explore = await testCommand(group, ['explore']);

    assert.isDefined(explore.error);
    assert.include(explore.error?.message, 'Unknown command');

    const completions = await testCommand(group, ['completions']);

    assert.isDefined(completions.error);
    assert.include(completions.error?.message, 'Unknown command');
  });

  it('passes arguments to a command group', async () => {
    let executed = false;

    const result = await testCommand(
      C.group(description, {
        nested: C(description, async () => {
          executed = true;
        })
      }),
      ['nested']
    );

    assert.isTrue(executed);
    assert.isUndefined(result.error);
    assert.isEmpty(result.stderr);
    assert.isEmpty(result.stdout);
  });

  it('captures validation output', async () => {
    const result = await testCommand(
      C(
        description,
        { testing: C.flag('string', 'A value', { required: true }) },
        handler
      )
    );

    assert.isDefined(result.error);
    assert.include(result.stderr, 'testing');
    assert.include(result.stdout, 'Usage');
  });

  it('captures help before a command parsing error', async () => {
    const result = await testCommand(
      C(description, handler),
      ['--unknown']
    );

    assert.isDefined(result.error);
    assert.include(result.stderr, 'Unknown flag');
    assert.include(result.stdout, 'Usage');
  });

  it('captures operational errors', async () => {
    const result = await testCommand(
      C(description, async () => {
        throw new OperationalError('@error');
      })
    );

    assert.instanceOf(result.error, OperationalError);
    assert.equal(result.stderr, '@error\n');
  });

  it('does not capture output from silent operational errors', async () => {
    const result = await testCommand(
      C(description, async () => {
        throw OperationalError.silent();
      })
    );

    assert.instanceOf(result.error, OperationalError);
    assert.isEmpty(result.stderr);
  });

  it('uses the supplied CLI name in help output', async () => {
    const result = await testCommand(
      C(description, handler),
      ['--help'],
      { cliName: '@cli', commandName: 'run' }
    );

    assert.include(result.stdout, '@cli run');
  });

  it('restores console methods after command execution', async () => {
    const log = console.log;

    const result = await testCommand(
      C(description, async () => {
        assert.notEqual(console.log, log);
        throw new Error('@handler');
      })
    );

    assert.equal(result.error?.message, '@handler');
    assert.equal(console.log, log);
  });
});
