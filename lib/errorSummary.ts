// Safe error logging. Server logs may be read by more people than the data they
// describe, and error messages can carry request details: email addresses,
// project URLs, response bodies or tokens. Only three short, structured fields
// are ever kept:
//   - name:   the error class (for example "AuthApiError", "TypeError")
//   - code:   a machine code (for example "invalid_credentials", "42501")
//   - status: an HTTP status number
// The message, stack, cause and every other property are dropped. Each field is
// checked against a strict pattern, so a crafted value cannot smuggle data in.

const NAME = /^[A-Za-z][A-Za-z0-9]{0,63}$/;
const CODE = /^[A-Za-z0-9_.-]{1,64}$/;

function field(source: unknown, key: string): unknown {
  return typeof source === "object" && source !== null && key in source
    ? (source as Record<string, unknown>)[key]
    : undefined;
}

/** For example "AuthApiError code=over_request_rate_limit status=429", or "unknown". */
export function errorSummary(error: unknown): string {
  const parts: string[] = [];
  const name = error instanceof Error ? error.name : undefined;
  if (typeof name === "string" && NAME.test(name)) parts.push(name);
  const code = field(error, "code");
  if (typeof code === "string" && CODE.test(code)) parts.push(`code=${code}`);
  const status = field(error, "status");
  if (typeof status === "number" && Number.isInteger(status) && status >= 100 && status <= 599) {
    parts.push(`status=${status}`);
  }
  return parts.length > 0 ? parts.join(" ") : "unknown";
}
