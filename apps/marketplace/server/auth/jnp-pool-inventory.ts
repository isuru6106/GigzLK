import 'server-only';

type PoolKind = 'BFF' | 'AUTH' | 'REVOKER' | 'PROVISIONER' | 'ADMIN' | 'SHARED';
export type PoolReading = Readonly<{ total: number; idle: number; waiting: number }>;
export type PoolEntry = Readonly<{ id: string; replica: string; kind: PoolKind; configuredMax: number; observed: PoolReading | null }>;
const label = (s: string) => /^[A-Za-z0-9_.:-]{1,64}$/.test(s);
// Captures only public pool counters, never connection URLs/options/credentials.
export function readPgPool(pool: { totalCount: number; idleCount: number; waitingCount: number }): PoolReading {
  return Object.freeze({ total: pool.totalCount, idle: pool.idleCount, waiting: pool.waitingCount });
}
export function collectPoolInventory(entries: readonly PoolEntry[]) {
  if (!entries.length || entries.length > 128) throw Error('Invalid JNP pool inventory');
  const ids = new Set<string>();
  const pools = entries.map(input => {
    const key = input.replica + '/' + input.id;
    if (!label(input.id) || !label(input.replica) || ids.has(key) ||
      !['BFF', 'AUTH', 'REVOKER', 'PROVISIONER', 'ADMIN', 'SHARED'].includes(input.kind) ||
      !Number.isSafeInteger(input.configuredMax) || input.configuredMax < 1 || input.configuredMax > 10000) throw Error('Invalid JNP pool inventory');
    ids.add(key);
    const reading = input.observed;
    if (reading && (![reading.total, reading.idle, reading.waiting].every(n => Number.isSafeInteger(n) && n >= 0) ||
      reading.idle > reading.total || reading.total > input.configuredMax)) throw Error('Invalid JNP pool inventory');
    return Object.freeze({ id: input.id, replica: input.replica, kind: input.kind, configuredMax: input.configuredMax,
      observed: reading ? Object.freeze({ total: reading.total, idle: reading.idle, waiting: reading.waiting }) : null });
  });
  const missing = pools.filter(p => !p.observed).map(p => p.replica + '/' + p.id);
  return Object.freeze({ pools: Object.freeze(pools), configuredConnections: pools.reduce((n, p) => n + p.configuredMax, 0),
    observedConnections: missing.length ? null : pools.reduce((n, p) => n + p.observed!.total, 0),
    unobservedPools: Object.freeze(missing) });
}
