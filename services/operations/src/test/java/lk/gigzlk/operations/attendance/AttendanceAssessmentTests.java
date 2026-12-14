package lk.gigzlk.operations.attendance;

import static org.junit.jupiter.api.Assertions.*;
import java.time.*;
import java.util.Optional;
import org.junit.jupiter.api.Test;

class AttendanceAssessmentTests {
    final Instant start = Instant.parse("2026-11-01T05:00:00Z");
    final Instant end = start.plusSeconds(7200);
    final AttendanceAssessment.Policy policy = new AttendanceAssessment.Policy(
            Duration.ofMinutes(5), Duration.ofMinutes(5), Duration.ofMinutes(10));
    @Test void boundariesAreInclusiveAndMissingIsOnlyAnObservation() {
        var result = AttendanceAssessment.evaluate(start, end, 3, end.plusSeconds(600),
                Optional.of(start.plusSeconds(300)), Optional.empty(), policy);
        assertEquals(AttendanceAssessment.CheckIn.ON_TIME, result.checkIn());
        assertEquals(AttendanceAssessment.CheckOut.AWAITING_CHECK_OUT, result.checkOut());
        assertEquals(AttendanceAssessment.CheckOut.MISSED_CHECK_OUT,
                AttendanceAssessment.evaluate(start,end,3,end.plusSeconds(601),Optional.of(start),Optional.empty(),policy).checkOut());
        assertEquals(AttendanceAssessment.CheckOut.AWAITING_CHECK_OUT,
                AttendanceAssessment.evaluate(start,end,3,end.plusSeconds(601),Optional.empty(),Optional.empty(),policy).checkOut());
    }
    @Test void delayedFutureEvidenceAndCorrectionsUseExplicitObservationTime() {
        assertEquals(AttendanceAssessment.CheckIn.NOT_OBSERVED,
                AttendanceAssessment.evaluate(start,end,1,start,Optional.of(start.plusSeconds(301)),Optional.empty(),policy).checkIn());
        assertEquals(AttendanceAssessment.CheckIn.LATE_CHECK_IN,
                AttendanceAssessment.evaluate(start,end,1,end,Optional.of(start.plusSeconds(301)),Optional.empty(),policy).checkIn());
        assertEquals(AttendanceAssessment.CheckOut.ON_TIME,
                AttendanceAssessment.evaluate(start,end,2,end,Optional.of(start),Optional.of(end.minusSeconds(300)),policy).checkOut());
        assertEquals(AttendanceAssessment.CheckOut.EARLY_CHECK_OUT,
                AttendanceAssessment.evaluate(start,end,2,end,Optional.of(start),Optional.of(end.minusSeconds(301)),policy).checkOut());
        assertThrows(IllegalArgumentException.class, () -> AttendanceAssessment.evaluate(start,end,1,end,
                Optional.of(start),Optional.of(start.minusSeconds(1)),policy));
        assertEquals(start, ZonedDateTime.ofInstant(start, ZoneId.of("America/New_York")).toInstant());
    }
    @Test void receivedTimeAndInjectedClockDoNotRewriteEventTime() {
        var clock=Clock.fixed(end,ZoneOffset.UTC);
        var delayed=new AttendanceAssessment.RecordedEvidence(start,end.plusSeconds(1));
        var checkout=new AttendanceAssessment.RecordedEvidence(end,end);
        assertTrue(AttendanceAssessment.evaluateRecorded(start,end,0,clock,Optional.of(delayed),Optional.of(checkout),policy).isEmpty());
        var recovered=AttendanceAssessment.evaluateRecorded(start,end,0,
                Clock.fixed(end.plusSeconds(2),ZoneOffset.UTC),Optional.of(delayed),Optional.of(checkout),policy).orElseThrow();
        assertEquals(AttendanceAssessment.CheckIn.ON_TIME,recovered.checkIn());
        assertEquals(AttendanceAssessment.CheckOut.ON_TIME,recovered.checkOut());
    }
}
