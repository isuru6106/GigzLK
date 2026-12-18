import type { MessageView } from '../../../packages/bff/service-contracts.ts';

// Start at zero: after-only polling cannot discover moderation of older messages.
// No cursor, plaintext or credentials survive reload. No partial snapshot on failure.
export async function recoverChatHistory(
  read: (after: string) => Promise<readonly MessageView[]>,
  assertCurrent: () => void,
): Promise<readonly MessageView[]> {
  let after = '0'; const messages: MessageView[] = [];
  for (let page = 0; page <= 20; page++) {
    assertCurrent();
    const rows = await read(after);
    assertCurrent();
    if (!Array.isArray(rows) || rows.length > 50) throw Error('Invalid history page');
    for (const row of rows) {
      if (typeof row.sequence !== 'string' || !/^[1-9][0-9]{0,18}$/.test(row.sequence) || BigInt(row.sequence) > BigInt('9223372036854775807') || BigInt(row.sequence) <= BigInt(after))
        throw Error('History cursor did not advance');
      after = row.sequence; messages.push(row);
    }
    if (messages.length > 1000) throw Error('History exceeds reviewed local cache capacity');
    if (rows.length < 50) return Object.freeze(messages);
  }
  throw Error('History recovery incomplete');
}
