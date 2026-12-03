package lk.gigzlk.dispute;

import java.time.Duration;

import org.springframework.dao.DataAccessException;
import org.springframework.transaction.TransactionException;

import lk.gigzlk.dispute.DisputeOutboxPublicationRepository.Claim;
import lk.gigzlk.dispute.DisputeOutboxTransport.Event;

/** Makes one explicit publication attempt on the calling thread. */
final class DisputeOutboxWorker {
    private static final Duration LEASE = Duration.ofSeconds(60);
    private static final Duration RETRY_DELAY = Duration.ofSeconds(30);

    private final DisputeOutboxPublicationRepository publications;
    private final DisputeOutboxTransport transport;

    DisputeOutboxWorker(
            DisputeOutboxPublicationRepository publications,
            DisputeOutboxTransport transport) {
        this.publications = publications;
        this.transport = transport;
    }

    Result processNext() {
        if (Thread.currentThread().isInterrupted()) {
            return new Result(Delivery.NOT_ATTEMPTED, Bookkeeping.INTERRUPTED);
        }
        var claimed = publications.claimNext(LEASE);
        if (Thread.currentThread().isInterrupted()) {
            return new Result(Delivery.NOT_ATTEMPTED, Bookkeeping.INTERRUPTED);
        }
        if (claimed.isEmpty()) {
            return new Result(Delivery.NOT_ATTEMPTED, Bookkeeping.NO_ELIGIBLE_EVENT);
        }

        Claim claim = claimed.orElseThrow();
        Event event = new Event(
            claim.eventId(), claim.aggregateId(), claim.aggregateVersion(),
            claim.eventType(), claim.schemaVersion(), claim.correlationId(),
            claim.occurredAt()
        );

        Delivery delivery;
        try {
            delivery = switch (transport.publish(event)) {
                case ACKNOWLEDGED -> Delivery.ACKNOWLEDGED;
                case NOT_ACKNOWLEDGED -> Delivery.NOT_ACKNOWLEDGED;
                case UNAVAILABLE -> Delivery.UNAVAILABLE;
                case null -> Delivery.UNCERTAIN;
            };
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            return new Result(Delivery.UNCERTAIN, Bookkeeping.INTERRUPTED);
        } catch (RuntimeException failure) {
            delivery = Delivery.UNCERTAIN;
        }
        if (Thread.currentThread().isInterrupted()) {
            return new Result(delivery, Bookkeeping.INTERRUPTED);
        }

        try {
            if (delivery == Delivery.ACKNOWLEDGED) {
                boolean recorded = publications.markPublished(claim.eventId(), claim.leaseToken());
                return new Result(delivery, recorded ? Bookkeeping.PUBLISHED : Bookkeeping.LEASE_LOST);
            }
            boolean scheduled = publications.scheduleRetry(claim.eventId(), claim.leaseToken(), RETRY_DELAY);
            return new Result(delivery, scheduled ? Bookkeeping.RETRY_SCHEDULED : Bookkeeping.LEASE_LOST);
        } catch (DataAccessException | TransactionException failure) {
            return new Result(delivery, Bookkeeping.WRITE_UNCONFIRMED);
        }
    }

    enum Delivery { NOT_ATTEMPTED, ACKNOWLEDGED, NOT_ACKNOWLEDGED, UNAVAILABLE, UNCERTAIN }

    enum Bookkeeping {
        NO_ELIGIBLE_EVENT, PUBLISHED, RETRY_SCHEDULED, LEASE_LOST, WRITE_UNCONFIRMED, INTERRUPTED
    }

    record Result(Delivery delivery, Bookkeeping bookkeeping) {}
}
