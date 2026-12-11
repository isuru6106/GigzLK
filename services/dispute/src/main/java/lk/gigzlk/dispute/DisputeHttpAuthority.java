package lk.gigzlk.dispute;

import jakarta.servlet.http.HttpServletRequest;
import org.springframework.stereotype.Component;

/** No request field or header can mint an internal ProofReference. */
@Component
public class DisputeHttpAuthority {
    public DisputeAuthorization.ProofReference resolve(HttpServletRequest request) {
        throw new DisputeAuthorization.UnavailableException();
    }
}
