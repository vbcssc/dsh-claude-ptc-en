/**
 * Join a line array into file content.
 *
 * Kept in its own zero-dependency module so the unit test can check the byte
 * output without loading the tool plugin, which imports the harness.
 * @module dsh-claude-ptc-en/join-lines
 */

/**
 * Join a line array into file content.
 * @param lines - one entry per line, without terminators.
 * @param trailingNewline - whether to terminate the last line.
 * @returns the exact text to write; an empty array yields empty text.
 */
export function joinLines(lines, trailingNewline = true) {
  const text = lines.join('\n')
  return trailingNewline && text.length > 0 ? text + '\n' : text
}
