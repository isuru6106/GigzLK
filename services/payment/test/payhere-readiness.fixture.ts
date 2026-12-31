// Offline preflight only. Never reads process.env, starts ingress, or grants authority.
export const callbackPath = '/internal/v1/payments/payhere/notify';
export type SandboxBindings = Readonly<{
  sandbox: string;
  returnUrl: string;
  cancelUrl: string;
  notifyUrl: string;
  approvedReturnOrigin: string;
  approvedCancelOrigin: string;
  approvedNotifyOrigin: string;
}>;
export function validateSandboxBindings(binding: SandboxBindings): void {
  const deny = () => {
    throw new Error('SANDBOX_BINDING_REJECTED');
  };
  if (binding.sandbox !== 'true') deny();
  const urls: string[] = [];
  for (const [value, approved, notify] of [
    [binding.returnUrl, binding.approvedReturnOrigin, false],
    [binding.cancelUrl, binding.approvedCancelOrigin, false],
    [binding.notifyUrl, binding.approvedNotifyOrigin, true],
  ] as const) {
    try {
      const url = new URL(value),
        origin = new URL(approved);
      if (
        value !== value.trim() ||
        url.protocol !== 'https:' ||
        url.username ||
        url.password ||
        url.hash ||
        url.search ||
        value.includes('?') ||
        value.includes('#') ||
        origin.origin !== approved ||
        url.origin !== approved ||
        (notify && value !== approved + callbackPath)
      )
        deny();
      urls.push(value);
    } catch {
      deny();
    }
  }
  if (new Set(urls).size !== 3) deny();
}
