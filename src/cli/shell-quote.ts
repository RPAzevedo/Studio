/** Quotes a value for pasting into a POSIX shell. Plain paths are left as they are. */
export function shellQuote(value: string): string {
  if (/^[\w@%+=:,./~-]+$/.test(value)) return value;
  return `'${value.replaceAll("'", `'\\''`)}'`;
}
