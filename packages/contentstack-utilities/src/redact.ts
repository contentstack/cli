const SECRET_NAMES =
  'password|authtoken|auth_token|access_token|refresh_token|management_token|delivery_token|tfa_token|mfaSecret|client_secret|token';
const MAY_HOLD_SECRET = /token|password|secret/i;
// A name and value inside JSON text. \1 matches quotes at the same depth when the JSON was escaped again.
const SECRET_IN_JSON = new RegExp(String.raw`(\\*)"(${SECRET_NAMES})\1"(\s*:\s*)\1"[\s\S]*?(?<!\\)\1"`, 'gi');
const SECRET_IN_URL = new RegExp(String.raw`([?&](?:${SECRET_NAMES})=)[^&\s"'#\\]+`, 'gi');

/** Hides secrets inside text, such as the body or address of a failed request, which key names do not reveal. */
export function redactText(text: string): string {
  if (!MAY_HOLD_SECRET.test(text)) return text;
  return text.replace(SECRET_IN_JSON, '$1"$2$1"$3$1"[REDACTED]$1"').replace(SECRET_IN_URL, '$1[REDACTED]');
}

/** Copies can carry read-only properties, and one of those must not stop the rest from being hidden. */
function replaceValue(node: any, key: string, value: string): void {
  if (!Reflect.set(node, key, value)) {
    Reflect.defineProperty(node, key, { value, configurable: true, enumerable: true, writable: true });
  }
}

/**
 * Replaces the value of every matching key in `obj`, in place, at any depth, and
 * hides secrets inside the remaining text. Cycles are followed once.
 * Written out here because the `traverse` package pulls in several hundred files at startup.
 */
export function redactKeys(obj: any, isSensitive: (key: string) => boolean | undefined): void {
  const seen = new WeakSet<object>();

  const visit = (node: any): void => {
    // Binary data has no named keys, so there is nothing to redact inside it.
    if (typeof node !== 'object' || node === null || ArrayBuffer.isView(node) || seen.has(node)) return;
    seen.add(node);

    for (const key of Object.keys(node)) {
      if (isSensitive(key)) {
        replaceValue(node, key, '[REDACTED]');
      } else if (typeof node[key] === 'string') {
        const text = redactText(node[key]);
        if (text !== node[key]) replaceValue(node, key, text);
      } else {
        visit(node[key]);
      }
    }
  };

  visit(obj);
}
