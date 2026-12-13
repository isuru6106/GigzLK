import { runtimeBoundary } from '../runtime-boundary';
import {
  OnePaySandboxProvider,
  readOnePaySandboxConfig,
} from './onepay.provider';
import type { OnePayProvider } from './collection.ports';

// Provider composition only: no collection authority, callback trust or funding grant.
export function createReviewedSandboxProvider(
  env: NodeJS.ProcessEnv = process.env,
  fetcher: typeof fetch = fetch,
): OnePayProvider {
  const boundary = runtimeBoundary(env);
  const enabled = env.ONEPAY_SANDBOX_ENABLED;
  if (enabled !== undefined && enabled !== 'false' && enabled !== 'true')
    throw new Error('Invalid OnePay sandbox switch');
  if (enabled !== 'true') return new OnePaySandboxProvider();
  if (
    boundary.profile !== 'REVIEWED_NON_PRODUCTION' ||
    env.ONEPAY_MODE !== 'sandbox'
  )
    throw new Error('Reviewed sandbox composition required');
  const config = readOnePaySandboxConfig(env);
  if (!config?.sandboxAppConfirmed || !config.wireContractConfirmed)
    throw new Error('Sandbox application and wire review required');
  const provider = new OnePaySandboxProvider(config, fetcher);
  const fields = [
    'PAYMENT_RUNTIME_PROFILE',
    'NODE_ENV',
    'ONEPAY_SANDBOX_ENABLED',
    'ONEPAY_MODE',
    'ONEPAY_APP_ID',
    'ONEPAY_APP_TOKEN',
    'ONEPAY_HASH_SALT',
    'ONEPAY_RETURN_URL',
    'ONEPAY_CHECKOUT_ORIGINS',
    'ONEPAY_TIMEOUT_MS',
    'ONEPAY_SANDBOX_APP_CONFIRMED',
    'ONEPAY_V3_WIRE_CONFIRMED',
  ];
  const pinned = Object.freeze(
    Object.fromEntries(fields.map((field) => [field, env[field]])),
  );
  const current = () => {
    runtimeBoundary(env);
    if (fields.some((field) => env[field] !== pinned[field]))
      throw new Error('Sandbox configuration or controls changed');
  };
  return Object.freeze({
    appId: provider.appId,
    enabled: true,
    async checkout(...args: Parameters<OnePayProvider['checkout']>) {
      current();
      const result = await provider.checkout(...args);
      current();
      return result;
    },
    async status(...args: Parameters<OnePayProvider['status']>) {
      current();
      const result = await provider.status(...args);
      current();
      return result;
    },
  });
}
