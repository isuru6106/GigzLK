import { Injectable, type OnModuleInit } from '@nestjs/common';
// Profile selection never supplies registration, resource policy or mutation permission.
export type RuntimeProfile = 'DISABLED' | 'REVIEWED_NON_PRODUCTION';
export function runtimeBoundary(env: NodeJS.ProcessEnv = process.env) {
  const profile = env.NOTIFICATION_RUNTIME_PROFILE ?? 'DISABLED';
  if (
    !['DISABLED', 'REVIEWED_NON_PRODUCTION'].includes(profile) ||
    (profile === 'REVIEWED_NON_PRODUCTION' &&
      (process.env.NODE_ENV === 'production' ||
        !['test', 'development'].includes(env.NODE_ENV ?? '')))
  ) {
    throw new Error('Invalid notification non-production profile');
  }
  return Object.freeze({
    profile: profile as RuntimeProfile,
    acceptingAuthorityInstalled: false as const,
    unresolvedContracts: Object.freeze([
      'RECIPIENT_ADMISSION',
      'PRODUCER_EVENT_NAMESPACE_GRANTS',
    ]),
  });
}

@Injectable()
export class RuntimeBoundaryGuard implements OnModuleInit {
  onModuleInit(): void {
    runtimeBoundary();
  }
}
