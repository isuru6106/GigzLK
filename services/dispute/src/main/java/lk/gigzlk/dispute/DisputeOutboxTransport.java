package lk.gigzlk.dispute;

import java.time.Instant;
import java.util.Objects;
import java.util.UUID;

/**
 * Internal transport boundary only.
 *
 * No live transport is provided or enabled.
 * This event is not an approved external wire envelope.
 */
public interface DisputeOutboxTransport {

    /**
     * Attempts one delivery outside a database transaction.
     *
     * ACKNOWLEDGED must mean the transport received confirmation from
     * its destination, not merely that an asynchronous send was queued.
     *
     * An uncertain result may already have reached the destination.
     * Retries must preserve the event ID, and consumers must deduplicate.
     *
     * Future live adapters must enforce bounded delivery time and propagate
     * interruption. An interrupted send may already have reached its destination.
     */
    DeliveryOutcome publish(Event event) throws InterruptedException;

    enum DeliveryOutcome {
        ACKNOWLEDGED,
        NOT_ACKNOWLEDGED,
        UNAVAILABLE
    }

    /**
     * Original event facts only.
     *
     * Publication lease tokens and attempt counts are deliberately
     * excluded from the transport payload.
     */
    record Event(
            UUID eventId,
            UUID aggregateId,
            long aggregateVersion,
            String eventType,
            int schemaVersion,
            UUID correlationId,
            Instant occurredAt) {

        public Event {
            Objects.requireNonNull(eventId, "eventId");
            Objects.requireNonNull(aggregateId, "aggregateId");
            Objects.requireNonNull(eventType, "eventType");
            Objects.requireNonNull(correlationId, "correlationId");
            Objects.requireNonNull(occurredAt, "occurredAt");

            if (aggregateVersion < 1) {
                throw new IllegalArgumentException(
                    "aggregateVersion must be positive"
                );
            }

            if (schemaVersion < 1) {
                throw new IllegalArgumentException(
                    "schemaVersion must be positive"
                );
            }

            if (eventType.isBlank() || eventType.indexOf('\0') >= 0) {
                throw new IllegalArgumentException(
                    "eventType must contain valid nonblank text"
                );
            }
        }

        @Override
        public String toString() {
            return "OutboxTransportEvent[redacted]";
        }
    }
}
