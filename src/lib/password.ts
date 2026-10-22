// Client side mirror of the server side password policy.
// The server accepts at least 8 characters and at most 72 UTF-8 bytes
// (72 bytes is the bcrypt input limit).

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_BYTES = 72;
// Upper bound for the HTML maxlength attribute. It counts characters, not
// bytes, so the byte limit is additionally enforced by getPasswordProblem().
export const PASSWORD_MAX_LENGTH = 72;

export function getUtf8ByteLength(value: string): number {
  let bytes = 0;
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    if (code <= 0x7f) bytes += 1;
    else if (code <= 0x7ff) bytes += 2;
    else if (code <= 0xffff) bytes += 3;
    else bytes += 4;
  }
  return bytes;
}

export type PasswordProblem = "too_short" | "too_long";

export function getPasswordProblem(value: string): PasswordProblem | null {
  if (value.length < PASSWORD_MIN_LENGTH) return "too_short";
  if (getUtf8ByteLength(value) > PASSWORD_MAX_BYTES) return "too_long";
  return null;
}
