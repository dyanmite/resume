/**
 * N5 — privacy-safe capture.
 * Capturing "everything" would also capture passwords and API keys. Before any
 * state is written to IndexedDB or sent to the server it goes through scrub():
 *  - keys whose name looks secret (apiKey, password, token, secret…) are dropped
 *  - string values that look like credentials are replaced with "[redacted]"
 */
const SECRET_KEY = /(pass(word)?|secret|token|api[-_]?key|apikey|credential|cvv|card[-_]?number)/i;

const CARD = /\b(?:\d[ -]?){13,19}\b/;
const SECRET_VALUE: RegExp[] = [
  CARD, // card-number-like digit runs (confirmed with a Luhn check)
  /\b(sk|pk|rk)[-_](live|test)?[-_]?[A-Za-z0-9]{12,}\b/, // provider-style API keys
  /\bAKIA[0-9A-Z]{16}\b/, // AWS access key id
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/, // GitHub tokens
  /\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}\b/, // JWT
  /\bBearer\s+[A-Za-z0-9._-]{16,}\b/i,
];

export const REDACTED = '[redacted]';

export function isSecretKey(key: string): boolean {
  return SECRET_KEY.test(key);
}

/** Our own HLC timestamps ("000001796126…:00003:dev_x") are long digit runs but not secrets. */
const HLC = /^\d{15}:\d{5}:[\w-]+$/;

/** Luhn checksum: real card numbers pass it, most random digit runs do not. */
function luhn(digits: string): boolean {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return sum % 10 === 0;
}

export function looksSecret(value: string): boolean {
  if (HLC.test(value)) return false;
  return SECRET_VALUE.some((re) => {
    const m = value.match(re);
    if (!m) return false;
    if (re === CARD) return luhn(m[0].replace(/\D/g, ''));
    return true;
  });
}

export function scrubValue<T>(value: T): T {
  if (typeof value === 'string') return (looksSecret(value) ? REDACTED : value) as T;
  if (Array.isArray(value)) return value.map((v) => scrubValue(v)) as T;
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (isSecretKey(k)) continue;
      out[k] = scrubValue(v);
    }
    return out as T;
  }
  return value;
}
