// Browser port, not the server-to-server Auth cancellation adapter. No browser
// cancellation/reconciliation wire contract is invented here.
export type AdmissionReadiness = Readonly<{ uiEnabled: boolean; domainAttachmentReady: boolean }>;
export const disabledAdmissionReadiness: AdmissionReadiness = Object.freeze({ uiEnabled: false, domainAttachmentReady: false });
export type AdmissionOutcome = Readonly<{ kind: 'cancelled' | 'replacement-ready' | 'pending' | 'unauthorized' | 'forbidden' }>;
export interface AuthAdmissionClient {
  readonly scope: string;
  readonly ready: boolean;
  cancel(): Promise<AdmissionOutcome>;
  reconcile(): Promise<AdmissionOutcome>;
}
export interface AuthAdmissionTransport {
  cancel(signal: AbortSignal): Promise<Response>;
  // Read-only recovery of the ORIGINAL operation, never another cancel POST.
  reconcile(signal: AbortSignal): Promise<Response>;
  // A reviewed adapter must verify browser context, original operation and terminal
  // settlement. A bare 200 or Auth-only cancellation verdict is insufficient:
  // BFF local disabling/completion must also be confirmed. replacement-ready
  // additionally requires separately reviewed current permission to start login.
  verify(response: Response, action: 'cancel' | 'reconcile', signal: AbortSignal): Promise<'cancelled' | 'replacement-ready' | 'pending'>;
}

export function createAuthAdmissionClient(scope: string, transport: AuthAdmissionTransport, timeoutMs = 15000, readiness: AdmissionReadiness = disabledAdmissionReadiness): AuthAdmissionClient {
  if (!scope || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2147483647) throw Error('Invalid cancellation client configuration');
  const ready = readiness.uiEnabled === true && readiness.domainAttachmentReady === true;
  async function request(action: 'cancel' | 'reconcile'): Promise<AdmissionOutcome> {
    if (!ready) return { kind: 'pending' };
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const work = async (): Promise<AdmissionOutcome> => {
        const response = await transport[action](controller.signal);
        controller.signal.throwIfAborted();
        if (response.redirected) return { kind: 'pending' };
        if (response.status !== 200) {
          void response.body?.cancel().catch(() => {});
          if (response.status === 401) return { kind: 'unauthorized' };
          if (response.status === 403) return { kind: 'forbidden' };
          // AUTH_UNAVAILABLE, other 5xx, unknown/missing outcomes: never retry mutation.
          return { kind: 'pending' };
        }
        const result = await transport.verify(response, action, controller.signal);
        controller.signal.throwIfAborted();
        return { kind: result === 'cancelled' ? 'cancelled' : action === 'reconcile' && result === 'replacement-ready' ? 'replacement-ready' : 'pending' };
      };
      const deadline = new Promise<AdmissionOutcome>(resolve => {
        timer = setTimeout(() => { controller.abort(); resolve({ kind: 'pending' }); }, timeoutMs);
      });
      return await Promise.race([work(), deadline]);
    } catch { return { kind: 'pending' }; }
    finally { if (timer !== undefined) clearTimeout(timer); }
  }
  return Object.freeze({ scope, ready, cancel: () => request('cancel'), reconcile: () => request('reconcile') });
}
