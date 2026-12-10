// Native HTTPS transport, reusing the reviewed Member 1 wire/signature boundary.
// No injected fetcher/TLS bypass, retry, public route, provisioner or runtime selection.
export async function createNativeCancellationTransport(configuration) {
  const module = await import(new URL('../../../../../apps/marketplace/server/auth/admission-cancellation-adapter.ts', import.meta.url).href);
  const options = configuration && Object.freeze({ authOrigin: configuration.authOrigin, timeoutMs: configuration.timeoutMs,
    assertionFor: configuration.assertionFor });
  const port = module.createAdmissionCancellationAdapter(options);
  return Object.freeze({ cancelAdmission: port.cancelAdmission.bind(port), domainAttachmentReady: false });
}
export function createDomainRuntime() {
  // Not configurable with a boolean/env flag. A reviewed gate implementation and
  // independently protected authority are intentionally missing deployment inputs.
  throw Error('Joint domain integration not accepted; runtime default-denying');
}
