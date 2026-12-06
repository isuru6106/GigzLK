package lk.gigzlk.reviews;

import java.time.Instant;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.security.access.AccessDeniedException;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class ReviewFoundationDomainTests {
    private static final Instant TIME = Instant.parse("2026-12-06T10:00:00.123456Z");

    @Test void identityAndCreationTimeAreStructuralMetadataOnly() {
        var id = UUID.randomUUID();
        var row = new ReviewFoundationRecord(id, TIME);
        assertEquals(id, row.id()); assertEquals(TIME, row.createdAt()); assertEquals(0, row.version());
    }
    @Test void identityAndTimeAreRequired() {
        assertThrows(NullPointerException.class, () -> new ReviewFoundationRecord(null, TIME));
        assertThrows(NullPointerException.class, () -> new ReviewFoundationRecord(UUID.randomUUID(), null));
    }
    @ParameterizedTest @ValueSource(strings = {"0000-12-31T23:59:59Z", "+10000-01-01T00:00:00Z", "2026-12-06T10:00:00.123456789Z"})
    void rejectsUnrepresentableOrLossyTimestamps(String time) {
        assertThrows(IllegalArgumentException.class, () -> new ReviewFoundationRecord(UUID.randomUUID(), Instant.parse(time)));
    }
    @Test void defaultAuthorizationAndEligibilityNeverInferPermissionFromIds() {
        var id = UUID.randomUUID();
        var authority = new UnavailableReviewAuthorization();
        assertThrows(AccessDeniedException.class, () -> authority.requireRead(id));
        assertThrows(AccessDeniedException.class, () -> authority.requireDisclosure(id));
        assertThrows(AccessDeniedException.class, () -> new UnavailableReviewEligibility().requireEligible(id, id, id));
    }
    @Test void deniedReadDoesNotTouchPersistence() {
        var repository = mock(ReviewFoundationRepository.class);
        var service = new ReviewFoundationQueryService(new UnavailableReviewAuthorization(), repository);
        assertThrows(AccessDeniedException.class, () -> service.read(UUID.randomUUID()));
        verifyNoInteractions(repository);
    }
    @Test void syntheticReadStillReauthorizesDisclosureAfterLookup() {
        var repository = mock(ReviewFoundationRepository.class);
        var authorization = mock(ReviewAuthorization.class); // Synthetic only.
        var id = UUID.randomUUID();
        when(repository.findById(id)).thenReturn(Optional.of(new ReviewFoundationRecord(id, TIME)));
        var service = new ReviewFoundationQueryService(authorization, repository);
        assertEquals(id, service.read(id).orElseThrow().id());
        var order = inOrder(authorization, repository);
        order.verify(authorization).requireRead(id); order.verify(repository).findById(id);
        order.verify(authorization).requireDisclosure(id);
    }
    @Test void absentMetadataCannotBypassDisclosureDenial() {
        var repository = mock(ReviewFoundationRepository.class);
        var authorization = mock(ReviewAuthorization.class);
        var id = UUID.randomUUID();
        when(repository.findById(id)).thenReturn(Optional.empty());
        doThrow(new AccessDeniedException("synthetic current denial")).when(authorization).requireDisclosure(id);
        assertThrows(AccessDeniedException.class, () -> new ReviewFoundationQueryService(authorization, repository).read(id));
    }
}
