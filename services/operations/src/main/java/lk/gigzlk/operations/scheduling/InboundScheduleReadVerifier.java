package lk.gigzlk.operations.scheduling;

import org.springframework.security.access.AccessDeniedException;

/**
 * Request-local port. A live implementation must independently authenticate
 * the incoming service and bind its operation/resource permission and delegated
 * proof to this exact query. Operations' outbound assertions do not do this.
 * Repeated checks belong to the same admitted request: a live verifier must
 * consume inbound replay identity once, revalidate current grants/binding on
 * disclosure, and never reuse that admission for another request. The live
 * admission/revalidation protocol is not implemented by this port.
 */
public interface InboundScheduleReadVerifier {
    default Context verify(ScheduleListQuery query) {
        throw new AccessDeniedException("Inbound schedule read authority unavailable");
    }

    /** Construction validates shape only; it does not authenticate either credential. */
    record Context(String serviceIdentity, String delegatedAccessToken) {
        public Context {
            // The trusted verifier must supply a stable, fully namespaced service identity.
            SchedulePrincipalScope.encode(serviceIdentity, "identity-validation");
            if (delegatedAccessToken == null || delegatedAccessToken.isBlank()
                    || delegatedAccessToken.length() > 16_384
                    || delegatedAccessToken.chars().anyMatch(c -> c <= 32 || c > 126))
                throw new IllegalArgumentException("Invalid delegated proof shape");
        }

        @Override public String toString() { return "InboundScheduleReadContext[redacted]"; }
    }
}
