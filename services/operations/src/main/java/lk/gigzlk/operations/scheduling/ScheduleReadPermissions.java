package lk.gigzlk.operations.scheduling;

import java.util.UUID;

/**
 * Current resource permission, never inferred from participant membership or roles.
 * A future live adapter must throw on unavailable authority, not turn it into
 * an authoritative false result. No cross-request decision caching is approved.
 */
public interface ScheduleReadPermissions {
    default boolean allows(ScheduleReadPolicy.Context context, UUID assignmentId, String permission) {
        return false;
    }
}
