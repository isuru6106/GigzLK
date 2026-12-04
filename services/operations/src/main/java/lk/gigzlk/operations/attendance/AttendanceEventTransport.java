package lk.gigzlk.operations.attendance;

import java.time.Instant;
import java.util.UUID;

/** Internal publication port. A transport must bound the attempt and confirm durable acceptance. */
interface AttendanceEventTransport {
    boolean publish(Event event) throws InterruptedException;

    record Event(
            UUID id, UUID scheduleId, String workerIdentity,
            AttendanceAction action, long scheduleVersion, Instant occurredAt
    ) {
    }
}