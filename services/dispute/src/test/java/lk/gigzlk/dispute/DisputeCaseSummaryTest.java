package lk.gigzlk.dispute;

import java.time.Instant;
import java.util.Arrays;
import java.util.List;
import java.util.UUID;

import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;

class DisputeCaseSummaryTest {

    private static final Instant CREATED_AT =
        Instant.parse("2026-12-01T10:00:00Z");

    @Test
    void projectionContainsOnlyTheIntendedSummaryFields() {
        List<String> components = Arrays.stream(
                DisputeCaseSummary.class.getRecordComponents()
            )
            .map(component -> component.getName())
            .toList();

        assertEquals(
            List.of(
                "caseId",
                "assignmentId",
                "status",
                "version",
                "createdAt",
                "updatedAt"
            ),
            components
        );
    }

    @Test
    void financialCapabilityRemainsUnavailableForBothSupportedStates() {
        DisputeCaseSummary opened = summary("OPEN", 1L, CREATED_AT);
        DisputeCaseSummary reviewed = summary(
            "UNDER_REVIEW",
            2L,
            CREATED_AT.plusSeconds(60)
        );

        assertEquals(
            DisputeCaseSummary.FinancialCapability.UNAVAILABLE,
            opened.financialCapability()
        );

        assertEquals(
            DisputeCaseSummary.FinancialCapability.UNAVAILABLE,
            reviewed.financialCapability()
        );
    }

    @Test
    void preservesOpaqueAssignmentReferenceAndExactInstants() {
        UUID caseId = UUID.randomUUID();
        String assignmentId = " assignment:opaque/123 ";
        Instant updatedAt = CREATED_AT.plusSeconds(60);

        DisputeCaseSummary summary = new DisputeCaseSummary(
            caseId,
            assignmentId,
            "UNDER_REVIEW",
            2L,
            CREATED_AT,
            updatedAt
        );

        assertAll(
            () -> assertEquals(caseId, summary.caseId()),
            () -> assertEquals(assignmentId, summary.assignmentId()),
            () -> assertEquals("UNDER_REVIEW", summary.status()),
            () -> assertEquals(2L, summary.version()),
            () -> assertEquals(CREATED_AT, summary.createdAt()),
            () -> assertEquals(updatedAt, summary.updatedAt())
        );
    }

    @Test
    void loggingRepresentationDoesNotExposeSummaryValues() {
        DisputeCaseSummary summary = summary(
            "OPEN",
            1L,
            CREATED_AT
        );

        assertEquals(
            "DisputeCaseSummary[redacted]",
            summary.toString()
        );
    }

    @Test
    void rejectsUnsupportedLifecycleState() {
        assertThrows(
            IllegalArgumentException.class,
            () -> summary("RESOLVED", 1L, CREATED_AT)
        );
    }

    @Test
    void rejectsInvalidVersionAndReversedTimestamps() {
        assertAll(
            () -> assertThrows(
                IllegalArgumentException.class,
                () -> summary("OPEN", 0L, CREATED_AT)
            ),
            () -> assertThrows(
                IllegalArgumentException.class,
                () -> summary(
                    "UNDER_REVIEW",
                    2L,
                    CREATED_AT.minusSeconds(1)
                )
            )
        );
    }

    private static DisputeCaseSummary summary(
            String status,
            long version,
            Instant updatedAt) {

        return new DisputeCaseSummary(
            UUID.randomUUID(),
            "synthetic-summary-assignment",
            status,
            version,
            CREATED_AT,
            updatedAt
        );
    }
}