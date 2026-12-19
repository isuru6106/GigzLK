import 'server-only';
export const phase3Origin = 'https://localhost:18444' as const;
export type BffPhase3Config = Readonly<{ enabled: boolean; origin: typeof phase3Origin }>;
export function readBffPhase3Config(env: Readonly<Record<string,string|undefined>> = process.env): BffPhase3Config {
  if (env.BFF_PHASE3_ENABLED === undefined || env.BFF_PHASE3_ENABLED === 'false') return Object.freeze({enabled:false,origin:phase3Origin});
  if (env.BFF_PHASE3_ENABLED !== 'true' || env.BFF_PHASE3_PROFILE !== 'LOCAL_REVIEWED_V1' ||
      !['test','development'].includes(env.NODE_ENV ?? '') || env.MARKETPLACE_BFF_ORIGIN !== phase3Origin)
    throw Error('BFF Phase3 configuration denied');
  return Object.freeze({enabled:true,origin:phase3Origin});
}
