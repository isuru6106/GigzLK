'use client';

import { useEffect, useId, useMemo, useRef, useSyncExternalStore } from 'react';
import type { AuthAdmissionClient, QuarantinedContext } from '../lib/auth-admission/client';
import { AuthAdmissionController, browserAdmissionStore, unavailableState, type AdmissionState, type AdmissionStore } from '../lib/auth-admission/controller';

export function AuthAdmissionUnavailable() {
  return <section className="card section" aria-label="Session recovery">
    <h2>Session recovery unavailable</h2>
    <p role="status">Session cancellation and recovery are not connected. Sign-in remains unavailable until the reviewed connection is ready.</p>
    <button className="button" disabled>Cancel pending sign-in</button>
    <button className="button" disabled>Start a new sign-in</button>
  </section>;
}

export function AuthAdmissionView({ state, onOpen, onDismiss, onConfirm, onReconcile, onReplacementContext, onRecoverContext }: {
  state: AdmissionState; onOpen: () => void; onDismiss: () => void; onConfirm: () => void;
  onReconcile: () => void; onReplacementContext?: () => void; onRecoverContext?: () => void;
}) {
  const heading = useId(), description = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    if (state.phase === 'confirming' && element && !element.open) element.showModal();
    return () => { if (element?.open) element.close(); };
  }, [state.phase]);
  const pending = ['submitting', 'pending', 'checking', 'bootstrapping', 'cancelled', 'handing-off', 'unauthorized', 'forbidden', 'handed-off'].includes(state.phase);
  const checkable = ['pending', 'cancelled', 'unauthorized', 'forbidden'].includes(state.phase);
  return <section className="card section admission-recovery" aria-label="Pending sign-in recovery">
    <h2>Pending sign-in</h2>
    <button className="button" onClick={onOpen} disabled={state.phase !== 'ready'}>Cancel pending sign-in</button>
    {state.phase === 'confirming' && <dialog ref={dialog} className="admission-dialog" role="alertdialog" aria-modal="true" aria-labelledby={heading} aria-describedby={description}
      onCancel={event => { event.preventDefault(); onDismiss(); }}>
      <h2 id={heading}>Cancel this pending sign-in?</h2>
      <p id={description}>We must verify cancellation before another sign-in can begin.</p>
      <div className="admission-actions"><button className="button" onClick={onDismiss}>Go back</button><button className="button" onClick={onConfirm}>Confirm cancellation</button></div>
    </dialog>}
    {pending && <div role="status" aria-live="polite"><h3>Session verification pending</h3>
      <p>Do not retry cancellation or start another sign-in while verification is unresolved.</p>
      {state.phase === 'submitting' && <p>Requesting cancellation.</p>}
      {state.phase === 'cancelled' && <p>Admission cancellation confirmed. Starting a new sign-in still requires a separate readiness check.</p>}
      {state.phase === 'handed-off' && <p>The context handoff may have completed. Recover the original context before continuing. No sign-in was started here.</p>}
      {state.phase === 'unauthorized' && <p role="alert">Your session could not be verified. Recovery remains locked.</p>}
      {state.phase === 'forbidden' && <p role="alert">You do not have permission to perform this action. Recovery remains locked.</p>}
      {(checkable || state.phase === 'checking') && <button className="button" onClick={onReconcile} disabled={state.phase === 'checking'}>{state.phase === 'checking' ? 'Checking session status...' : 'Check session status'}</button>}
    </div>}
    {state.phase === 'replacement-ready' && <p role="status">Session verification resolved. You may request a quarantined sign-in context while readiness is current.</p>}
    {state.phase === 'unavailable' && <p role="status">Session recovery is unavailable. Do not start another sign-in if an earlier attempt is unresolved.</p>}
    <button className="button" onClick={onReplacementContext} disabled={state.phase !== 'replacement-ready' || !Number.isFinite(Date.parse(state.expiresAt ?? '')) || !onReplacementContext}>Prepare a new sign-in</button>
    {onRecoverContext && <button className="button" onClick={onRecoverContext} disabled={['confirming', 'submitting', 'checking', 'bootstrapping', 'handing-off', 'unavailable'].includes(state.phase)}>Recover session context</button>}
  </section>;
}

export type AuthAdmissionProps = Readonly<{ scope: string; client?: AuthAdmissionClient; store?: AdmissionStore }>;
export function useAuthAdmission({ scope, client, store }: AuthAdmissionProps) {
  const tracking = useMemo(() => store ?? browserAdmissionStore(), [store]);
  const controller = useMemo(() => new AuthAdmissionController(scope, client, tracking), [scope, client, tracking]);
  const state = useSyncExternalStore(controller.subscribe, controller.snapshot, () => unavailableState);
  useEffect(() => {
    if (state.phase !== 'replacement-ready' || !state.expiresAt) return;
    let timer: ReturnType<typeof setTimeout>;
    const check = () => {
      const remaining = Date.parse(state.expiresAt!) - Date.now();
      if (!Number.isFinite(remaining) || remaining <= 0) controller.expireReadiness();
      else timer = setTimeout(check, Math.min(remaining, 2147483647));
    };
    check(); return () => clearTimeout(timer);
  }, [state.phase, state.expiresAt, controller]);
  return { state, controller, replacementLoginDisabled: state.phase !== 'replacement-ready' };
}

// Member 1 composes this inside its CLIENT auth screen. No service assertion,
// admission reference, login credentials or server-only adapter enters props.
export function AuthAdmissionRecovery(props: AuthAdmissionProps & { onQuarantinedContext?: (context: QuarantinedContext) => Promise<void> }) {
  const { state, controller } = useAuthAdmission(props);
  return <AuthAdmissionView state={state} onOpen={controller.open} onDismiss={controller.dismiss}
    onConfirm={() => { void controller.confirm(); }} onReconcile={() => { void controller.reconcile(); }}
    onReplacementContext={props.onQuarantinedContext ? () => { void controller.handoffReplacement(props.onQuarantinedContext!); } : undefined}
    onRecoverContext={props.onQuarantinedContext ? () => { void controller.recoverContext(props.onQuarantinedContext!); } : undefined} />;
}
