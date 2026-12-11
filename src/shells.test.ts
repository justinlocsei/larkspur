import { assert, describe, it } from 'vitest';

import { quote, quoteIfNeeded } from './shells.ts';

describe('quote', () => {
  it('wraps simple strings in single quotes', () => {
    assert.equal(quote('alfa'), "'alfa'");
  });

  it('escapes embedded single quotes', () => {
    assert.equal(quote("it's"), "'it'\\''s'");
  });
});

describe('quoteIfNeeded', () => {
  it('leaves simple paths unquoted', () => {
    assert.equal(quoteIfNeeded('/opt/bin/test-cli'), '/opt/bin/test-cli');
  });

  it('quotes strings with whitespace', () => {
    assert.equal(quoteIfNeeded('/my tools/cli'), "'/my tools/cli'");
  });

  it('quotes empty strings', () => {
    assert.equal(quoteIfNeeded(''), "''");
  });
});
