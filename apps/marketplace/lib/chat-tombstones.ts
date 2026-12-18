import type { MessageView } from "../../../packages/bff/service-contracts.ts";
// No revision exists on the wire. Within this mounted scope null is irreversible.
// Never evict a tombstone to admit text. Exhaustion denies new data until review.
export function createChatTombstones(maxEntries = 1000) {
  const scopes = new Map<string, Map<string, MessageView>>();
  let size = 0;
  let version = 0;
  const listeners = new Set<() => void>();
  return Object.freeze({
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    snapshot() { return version; },
    read(conversation: string, sequence: string) { return scopes.get(conversation)?.get(sequence); },
    merge(
      conversation: string,
      incoming: readonly MessageView[],
    ): MessageView[] {
      const previous =
        scopes.get(conversation) ?? new Map<string, MessageView>();
      const next = new Map(previous);
      for (const item of incoming) {
        const old = next.get(item.sequence);
        if (
          old &&
          (old.senderId !== item.senderId || old.createdAt !== item.createdAt)
        )
          throw Error("Message identity conflict");
        if (old?.text === null) continue;
        if (old && item.text !== null && old.text !== item.text)
          throw Error("Message content conflict");
        next.set(
          item.sequence,
          Object.freeze({
            ...item,
            ...(item.text === null ? { deleted: true as const } : {}),
          }),
        );
      }
      const added = next.size - previous.size;
      if (size + added > maxEntries)
        throw Error("Chat cache requires reviewed refresh");
      scopes.set(conversation, next);
      size += added;
      version++; for (const listener of listeners) listener();
      // Deduplicate while preserving the server page/event order, not inferred gaps.
      return [...new Set(incoming.map((item) => item.sequence))].map((key) =>
        next.get(key)!,
      );
    },
  });
}
