package lk.gigzlk.dispute;

import java.time.Duration;
import java.time.Instant;
import java.util.Optional;
import java.util.UUID;

import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.junit.jupiter.MockitoExtension;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.springframework.dao.DataAccessResourceFailureException;

import lk.gigzlk.dispute.DisputeOutboxPublicationRepository.Claim;
import lk.gigzlk.dispute.DisputeOutboxTransport.DeliveryOutcome;
import lk.gigzlk.dispute.DisputeOutboxWorker.Bookkeeping;
import lk.gigzlk.dispute.DisputeOutboxWorker.Delivery;
import lk.gigzlk.dispute.DisputeOutboxWorker.Result;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
class DisputeOutboxWorkerTest {
    private final DisputeOutboxPublicationRepository publications =
        mock(DisputeOutboxPublicationRepository.class);
    private final DisputeOutboxTransport transport = mock(DisputeOutboxTransport.class);
    private final MeterRegistry meters = new SimpleMeterRegistry();
    private final DisputeOutboxWorker worker = new DisputeOutboxWorker(publications, transport, meters);
    private final Claim claim = new Claim(
        UUID.randomUUID(), UUID.randomUUID(), 2, "dispute.review.started", 1,
        UUID.randomUUID(), Instant.EPOCH, UUID.randomUUID(), Instant.EPOCH.plusSeconds(60), 1
    );

    @Test
    void emptyClaimDoesNotSend() {
        when(publications.claimNext(Duration.ofSeconds(60))).thenReturn(Optional.empty());

        assertEquals(new Result(Delivery.NOT_ATTEMPTED, Bookkeeping.NO_ELIGIBLE_EVENT), worker.processNext());
        var counter = meters.get("dispute.outbox.polls")
            .tags("delivery", "not_attempted", "bookkeeping", "no_eligible_event")
            .counter();
        assertEquals(1.0, counter.count());
        assertEquals(2, counter.getId().getTags().size());
        verifyNoInteractions(transport);
        verify(publications).claimNext(Duration.ofSeconds(60));
        verifyNoMoreInteractions(publications);
    }

    @ParameterizedTest
    @EnumSource(value = DeliveryOutcome.class, names = "ACKNOWLEDGED", mode = EnumSource.Mode.EXCLUDE)
    void unconfirmedDeliverySchedulesRetry(DeliveryOutcome outcome) throws InterruptedException {
        claimEvent();
        when(transport.publish(any())).thenReturn(outcome);
        when(publications.scheduleRetry(claim.eventId(), claim.leaseToken(), Duration.ofSeconds(30)))
            .thenReturn(true);

        assertEquals(new Result(Delivery.valueOf(outcome.name()), Bookkeeping.RETRY_SCHEDULED), worker.processNext());
        verify(transport).publish(any());
        verify(publications).scheduleRetry(claim.eventId(), claim.leaseToken(), Duration.ofSeconds(30));
        verify(publications).claimNext(Duration.ofSeconds(60));
        verifyNoMoreInteractions(publications, transport);
    }

    @Test
    void nullOutcomeWithLostLeaseRemainsUncertain() throws InterruptedException {
        claimEvent();
        when(transport.publish(any())).thenReturn(null);

        assertEquals(new Result(Delivery.UNCERTAIN, Bookkeeping.LEASE_LOST), worker.processNext());
        verify(transport).publish(any());
        verify(publications).scheduleRetry(claim.eventId(), claim.leaseToken(), Duration.ofSeconds(30));
        verify(publications).claimNext(Duration.ofSeconds(60));
        verifyNoMoreInteractions(publications, transport);
    }

    @Test
    void transportExceptionSchedulesRetryWithoutDisclosingDetails() throws InterruptedException {
        claimEvent();
        when(transport.publish(any())).thenThrow(new IllegalStateException("private transport details"));
        when(publications.scheduleRetry(claim.eventId(), claim.leaseToken(), Duration.ofSeconds(30)))
            .thenReturn(true);

        assertEquals(new Result(Delivery.UNCERTAIN, Bookkeeping.RETRY_SCHEDULED), worker.processNext());
        verify(transport).publish(any());
        verifyNoMoreInteractions(transport);
    }

    @Test
    void acknowledgedWriteFailureDoesNotResendOrScheduleRetry() throws InterruptedException {
        claimEvent();
        when(transport.publish(any())).thenReturn(DeliveryOutcome.ACKNOWLEDGED);
        when(publications.markPublished(claim.eventId(), claim.leaseToken()))
            .thenThrow(new DataAccessResourceFailureException("private database details"));

        assertEquals(new Result(Delivery.ACKNOWLEDGED, Bookkeeping.WRITE_UNCONFIRMED), worker.processNext());
        assertEquals(1.0, meters.get("dispute.outbox.polls")
            .tags("delivery", "acknowledged", "bookkeeping", "write_unconfirmed")
            .counter().count());
        assertNull(meters.find("dispute.outbox.polls").tag("bookkeeping", "published").counter());
        verify(transport).publish(any());
        verify(publications).markPublished(claim.eventId(), claim.leaseToken());
        verify(publications).claimNext(Duration.ofSeconds(60));
        verifyNoMoreInteractions(publications, transport);
    }

    @Test
    void interruptedSendPreservesInterruptAndLeavesLeaseForRecovery() throws InterruptedException {
        claimEvent();
        when(transport.publish(any())).thenThrow(new InterruptedException());
        try {
            assertEquals(new Result(Delivery.UNCERTAIN, Bookkeeping.INTERRUPTED), worker.processNext());
            assertTrue(Thread.currentThread().isInterrupted());
        } finally {
            Thread.interrupted();
        }
        verify(transport).publish(any());
        verify(publications).claimNext(Duration.ofSeconds(60));
        verifyNoMoreInteractions(publications, transport);
    }

    @Test
    void alreadyInterruptedCallerDoesNotClaim() {
        Thread.currentThread().interrupt();
        try {
            assertEquals(new Result(Delivery.NOT_ATTEMPTED, Bookkeeping.INTERRUPTED), worker.processNext());
            assertTrue(Thread.currentThread().isInterrupted());
        } finally {
            Thread.interrupted();
        }
        verifyNoInteractions(publications, transport);
    }

    @Test
    void metricsFailureLeavesSuccessfulPublicationResultAvailable() throws InterruptedException {
        claimEvent();
        when(transport.publish(any())).thenReturn(DeliveryOutcome.ACKNOWLEDGED);
        when(publications.markPublished(claim.eventId(), claim.leaseToken())).thenReturn(true);
        MeterRegistry brokenMeters = mock(MeterRegistry.class);
        when(brokenMeters.counter("dispute.outbox.polls", "delivery", "acknowledged",
            "bookkeeping", "published")).thenThrow(new IllegalStateException("registry unavailable"));
        var instrumentedWorker = new DisputeOutboxWorker(publications, transport, brokenMeters);

        assertEquals(new Result(Delivery.ACKNOWLEDGED, Bookkeeping.PUBLISHED),
            instrumentedWorker.processNext());
        verify(transport).publish(any());
        verify(publications).markPublished(claim.eventId(), claim.leaseToken());
        verify(publications).claimNext(Duration.ofSeconds(60));
        verifyNoMoreInteractions(publications, transport);
    }

    private void claimEvent() {
        when(publications.claimNext(Duration.ofSeconds(60))).thenReturn(Optional.of(claim));
    }
}
