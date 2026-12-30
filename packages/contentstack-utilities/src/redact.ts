/**
 * Replaces the value of every matching key in `obj`, in place, at any depth. Cycles are followed once.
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
        node[key] = '[REDACTED]';
      } else {
        visit(node[key]);
      }
    }
  };

  visit(obj);
}
