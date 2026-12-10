import 'server-only';
// Structural signature of #296 RecoveryDomainAttachmentFactory.create. Keep Nest,
// its database/config and pool ownership in Auth; never import its server runtime
// into Next or add another BFF-owned Auth pool. No accepting fallback exists.
export type SharedAuthDomainBinding = Readonly<{
  lifecycle: unknown;
  executionBudget: Readonly<{ remainingMs(): number }>;
  afterCommit(): void;
}>;
export interface SharedAuthAttachmentFactory<A, D, B extends SharedAuthDomainBinding, E> {
  readonly domainAttachmentReady: false;
  create(options: Readonly<{ expectedRole: string; expectedDatabase: string; bind(authorization: A, deadline: D): B }>): Readonly<{ bind(authorization: A, deadline: D): E }>;
}
export function bindSharedAuthAttachment<A, D, B extends SharedAuthDomainBinding, E>(factory: SharedAuthAttachmentFactory<A, D, B, E>, options: Readonly<{
  expectedRole: string; expectedDatabase: string; bind(authorization: A, deadline: D): B;
}>) {
  if (factory.domainAttachmentReady !== false || typeof factory.create !== 'function' || !options.expectedRole || !options.expectedDatabase) throw Error('Auth attachment unavailable');
  const create = factory.create.bind(factory), bind = options.bind.bind(options);
  // B includes the existing synchronous lifecycle/executionBudget/afterCommit
  // binding. Forward it intact: afterCommit must remain the driver's FINAL
  // post-cleanup disclosure check, never an early permission projection.
  return create(Object.freeze({ expectedRole: options.expectedRole, expectedDatabase: options.expectedDatabase, bind }));
}
