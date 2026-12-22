/**
 * Turns a Cloudinary SDK error into a short, log-safe description.
 *
 * Cloudinary's error text can contain account details: the API key ("Unknown API key 1234"),
 * the cloud name, request signatures with the string that was signed, and (signed) URLs.
 * Those are removed here, so only the HTTP status, the error name and the reason are logged.
 * The client never receives any of it.
 */

const MAX_MESSAGE_LENGTH = 200;

export interface CloudinaryErrorSummary {
  httpCode: number | null;
  name: string;
  message: string;
}

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Values that must never appear in a log line, longest first so overlaps are fully masked. */
const maskValues = (text: string, values: (string | undefined)[]) =>
  values
    .filter((value): value is string => Boolean(value && value.length >= 3))
    .sort((a, b) => b.length - a.length)
    .reduce((out, value) => out.replace(new RegExp(escapeRegExp(value), "gi"), "[redacted]"), text);

export const sanitizeCloudinaryMessage = (
  raw: unknown,
  credentials: (string | undefined)[] = [],
): string => {
  let text = typeof raw === "string" ? raw : "";
  text = maskValues(text, credentials);
  text = text
    // "Invalid Signature abc… String to sign - 'folder=…&timestamp=…'."
    .replace(/string to sign\s*-\s*'[^']*'?/gi, "String to sign - [redacted]")
    .replace(/https?:\/\/\S+/gi, "[url]")
    .replace(/\b(api_key|api_secret|signature|access_token|token)\s*[=:]\s*\S+/gi, "$1=[redacted]")
    .replace(/\b[a-f0-9]{16,}\b/gi, "[redacted]")
    .replace(/\b\d{6,}\b/g, "[number]")
    .replace(/[A-Za-z0-9+/_-]{24,}={0,2}/g, "[redacted]")
    .replace(/\s+/g, " ")
    .trim();
  return text.length > MAX_MESSAGE_LENGTH ? `${text.slice(0, MAX_MESSAGE_LENGTH)}…` : text;
};

export const describeCloudinaryError = (
  error: unknown,
  credentials: (string | undefined)[] = [],
): CloudinaryErrorSummary => {
  const source = (error ?? {}) as { http_code?: unknown; name?: unknown; message?: unknown };
  const httpCode = Number(source.http_code);
  const name =
    typeof source.name === "string" && /^[A-Za-z]{1,40}$/.test(source.name) ? source.name : "Error";
  return {
    httpCode: Number.isInteger(httpCode) && httpCode > 0 ? httpCode : null,
    name,
    message: sanitizeCloudinaryMessage(source.message, credentials) || "no message",
  };
};
