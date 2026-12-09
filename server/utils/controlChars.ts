/**
 * Checks whether a string contains ASCII control characters (0x00-0x1F)
 * and optionally DEL (0x7F), without relying on control-character regex literals.
 */
export function hasAsciiControlChars(input: string, includeDelete = false): boolean {
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    if (code <= 0x1f || (includeDelete && code === 0x7f)) {
      return true;
    }
  }
  return false;
}

/**
 * Strips null bytes and non-printable ASCII control characters while preserving
 * tabs (\t), newlines (\n), and carriage returns (\r) for subsequent normalization.
 */
export function stripDisallowedControlChars(input: string): string {
  let out = '';
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    const isAllowedWhitespace = code === 0x09 || code === 0x0a || code === 0x0d;
    if ((code <= 0x1f && !isAllowedWhitespace) || code === 0x7f) {
      continue;
    }
    out += input[i];
  }
  return out;
}
