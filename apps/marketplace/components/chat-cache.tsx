'use client';
import { createContext, useContext, useState, useSyncExternalStore, type ReactNode } from 'react';
import { createChatTombstones } from '../lib/chat-tombstones';
type Cache = ReturnType<typeof createChatTombstones>;
const Context = createContext<Cache | undefined>(undefined);
// Page-owned memory, never module-global or shared between browser identities.
export function ChatCacheProvider({ children }: { children: ReactNode }) {
  const [cache] = useState(createChatTombstones);
  return <Context.Provider value={cache}>{children}</Context.Provider>;
}
export function useChatCache() {
  const context = useContext(Context), [local] = useState(createChatTombstones);
  const cache = context ?? local;
  useSyncExternalStore(cache.subscribe, cache.snapshot, () => 0);
  return cache;
}
