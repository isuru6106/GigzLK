import { createHash } from 'node:crypto';

// Internal fingerprint v1, not a claim to implement a reviewed domain wire schema.
// Key ordering is ignored; array order and all field values remain significant.
export function canonicalInboxJson(value: unknown): string {
  let nodes = 0;
  const visit = (input: unknown, depth: number): string => {
    if (++nodes > 10000 || depth > 32) throw new Error('EVENT_TOO_COMPLEX');
    if (
      input === null ||
      typeof input === 'boolean' ||
      typeof input === 'string'
    )
      return JSON.stringify(input);
    if (
      typeof input === 'number' &&
      Number.isFinite(input) &&
      (!Number.isInteger(input) || Number.isSafeInteger(input))
    )
      return JSON.stringify(input);
    if (Array.isArray(input)) {
      if (
        Object.keys(input).length !== input.length ||
        Object.getOwnPropertySymbols(input).length > 0
      )
        throw new Error('INVALID_EVENT_JSON');
      const items: string[] = [];
      for (let i = 0; i < input.length; i++) {
        const property = Object.getOwnPropertyDescriptor(input, String(i));
        if (!property || !('value' in property))
          throw new Error('INVALID_EVENT_JSON');
        items.push(visit(property.value, depth + 1));
      }
      return '[' + items.join(',') + ']';
    }
    if (
      typeof input !== 'object' ||
      input === null ||
      ![Object.prototype, null].includes(
        Object.getPrototypeOf(input) as object | null,
      ) ||
      Object.getOwnPropertySymbols(input).length > 0
    )
      throw new Error('INVALID_EVENT_JSON');
    const record = input as Record<string, unknown>;
    return (
      '{' +
      Object.keys(record)
        .sort()
        .map((key) => {
          const property = Object.getOwnPropertyDescriptor(record, key);
          if (!property || !('value' in property))
            throw new Error('INVALID_EVENT_JSON');
          return JSON.stringify(key) + ':' + visit(property.value, depth + 1);
        })
        .join(',') +
      '}'
    );
  };
  const encoded = visit(value, 0);
  if (Buffer.byteLength(encoded, 'utf8') > 65536)
    throw new Error('EVENT_TOO_LARGE');
  return encoded;
}

export function inboxFingerprint(canonical: string): string {
  return createHash('sha256')
    .update('notification-inbox-v1\0')
    .update(canonical)
    .digest('hex');
}
