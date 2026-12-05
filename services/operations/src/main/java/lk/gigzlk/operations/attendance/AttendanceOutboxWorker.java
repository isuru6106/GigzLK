package lk.gigzlk.operations.attendance;

import org.springframework.dao.DataAccessException;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/** Processes one event on demand. A production caller and transport are separate. */
final class AttendanceOutboxWorker {
    private final AttendanceOutboxPublicationRepository publications;
    private final AttendanceEventTransport transport;

    AttendanceOutboxWorker(AttendanceOutboxPublicationRepository publications, AttendanceEventTransport transport) {
        this.publications = publications;
        this.transport = transport;
    }

    Result processNext() {
        if (TransactionSynchronizationManager.isActualTransactionActive()) {
            throw new IllegalStateException("Attendance publication must run outside a database transaction");
        }
        if (Thread.currentThread().isInterrupted()) {
            return Result.INTERRUPTED;
        }
        var claimed = publications.claimNext();
        if (Thread.currentThread().isInterrupted()) {
            return Result.INTERRUPTED;
        }
        if (claimed.isEmpty()) {
            return Result.NO_EVENT;
        }

        var claim = claimed.orElseThrow();
        boolean acknowledged;
        try {
            acknowledged = transport.publish(claim.event());
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            return Result.INTERRUPTED;
        } catch (RuntimeException uncertain) {
            acknowledged = false;
        }
        if (Thread.currentThread().isInterrupted()) {
            return Result.INTERRUPTED;
        }

        try {
            if (acknowledged) {
                return publications.markPublished(claim) ? Result.PUBLISHED : Result.LEASE_LOST;
            }
            return publications.scheduleRetry(claim) ? Result.RETRY_SCHEDULED : Result.LEASE_LOST;
        } catch (DataAccessException unconfirmed) {
            return Result.BOOKKEEPING_UNCONFIRMED;
        }
    }

    enum Result {
        NO_EVENT,
        PUBLISHED,
        RETRY_SCHEDULED,
        LEASE_LOST,
        BOOKKEEPING_UNCONFIRMED,
        INTERRUPTED
    }
}