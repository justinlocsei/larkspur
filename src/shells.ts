// A string that is safe to use as an unquoted Unix-style shell word
const SHELL_SAFE = /^[a-zA-Z0-9_./@+-]+$/;

/**
 * Quote a string for safe use in Unix-style shells
 */
export function quote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

/**
 * Quote a string only when it contains shell metacharacters or whitespace
 */
export function quoteIfNeeded(value: string): string {
  return (value.length === 0 || !SHELL_SAFE.test(value))
    ? quote(value)
    : value;
}
