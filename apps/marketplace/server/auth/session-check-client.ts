import 'server-only';
import type { AuthPort, Binding } from './ports.ts';
import type { Budget, InternalClients, ServiceCredentials } from '../../../../packages/bff/internal-http.ts';
import { WireError, uuid } from '../../../../packages/bff/service-contracts.ts';
// Additive implementation of current() only. Login/admission/reference/replacement
// transport and accepting custody remain independently gated and unchanged.
export function createAuthCurrentAdapter(options: Readonly<{
  clients: InternalClients;
  authorize(binding: Binding, accessToken: string): Promise<Readonly<{ sessionId: string; budget: Budget; credentials: ServiceCredentials }>>;
}>): AuthPort['current'] {
  const authorize = options.authorize.bind(options), clients = options.clients;
  return async (input, accessToken) => {
    const binding = Object.freeze({ ...input, admission: Object.freeze({ ...input.admission }) });
    const selected = await authorize(binding, accessToken), sessionId = selected.sessionId;
    if (!uuid(sessionId)) throw new WireError();
    const credentials = Object.freeze({ authorization: selected.credentials.authorization, serviceAssertion: selected.credentials.serviceAssertion });
    try {
      const result = await clients.call('auth.check', { accessToken }, selected.budget, credentials);
      if (result.sessionId !== sessionId) throw new WireError();
      return result;
    } catch (error) {
      if (error instanceof WireError && error.status === 401) return { status: 'INVALID', audience: 'marketplace', sessionId };
      throw new WireError(); // Unavailable is not invalid/anonymous or replacement permission.
    }
  };
}
