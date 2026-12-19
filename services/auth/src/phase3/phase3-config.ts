export type Phase3Config = Readonly<{
  enabled: boolean;
  workerEnabled: boolean;
  origin: string;
  resetPath: string | undefined;
  verificationPath: string | undefined;
  pollMs: number;
}>;
export function phase3Config(
  env: NodeJS.ProcessEnv = process.env,
): Phase3Config {
  const enabled = env.AUTH_PHASE3_ENABLED === 'true',
    workerEnabled = env.AUTH_PHASE3_RESET_WORKER_ENABLED === 'true';
  for (const name of [
    'AUTH_PHASE3_ENABLED',
    'AUTH_PHASE3_RESET_WORKER_ENABLED',
  ])
    if (env[name] !== undefined && !['true', 'false'].includes(env[name]))
      throw Error('Invalid Phase3 flag');
  if (
    (enabled || workerEnabled) &&
    (!['test', 'development'].includes(env.NODE_ENV ?? '') ||
      env.AUTH_PHASE3_PROFILE !== 'LOCAL_REVIEWED_V1' ||
      env.AUTH_PHASE3_PUBLIC_ORIGIN !== 'https://localhost:18444')
  )
    throw Error('Phase3 accepting profile unavailable');
  if (workerEnabled && !enabled)
    throw Error('Phase3 worker needs explicit accepting opt-in');
  const path = (v: string | undefined) => {
    if (v === undefined) return undefined;
    if (
      !/^\/[A-Za-z0-9/_-]+$/.test(v) ||
      new URL(v, 'https://localhost:18444').pathname !== v
    )
      throw Error('Invalid Phase3 link path');
    return v;
  };
  const pollMs =
    env.AUTH_PHASE3_POLL_MS === undefined
      ? 1000
      : Number(env.AUTH_PHASE3_POLL_MS);
  if (!Number.isSafeInteger(pollMs) || pollMs < 100 || pollMs > 60000)
    throw Error('Invalid Phase3 poll budget');
  const resetPath = path(env.AUTH_PHASE3_RESET_PATH),
    verificationPath = path(env.AUTH_PHASE3_VERIFICATION_PATH);
  if (workerEnabled && (!resetPath || !verificationPath))
    throw Error('Explicit reviewed reset and verification paths required');
  return Object.freeze({
    enabled,
    workerEnabled,
    origin: 'https://localhost:18444',
    resetPath,
    verificationPath,
    pollMs,
  });
}
