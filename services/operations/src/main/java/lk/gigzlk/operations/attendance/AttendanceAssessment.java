package lk.gigzlk.operations.attendance;

import java.time.Duration;
import java.time.Instant;
import java.util.Objects;
import java.util.Optional;

/** Pure observation, not a penalty/no-show decision. Never replaces recorded evidence. */
public record AttendanceAssessment(CheckIn checkIn, CheckOut checkOut, long scheduleRevision, Instant asOf) {
    public enum CheckIn { NOT_OBSERVED, ON_TIME, LATE_CHECK_IN }
    public enum CheckOut { NOT_DUE, AWAITING_CHECK_OUT, ON_TIME, EARLY_CHECK_OUT, MISSED_CHECK_OUT }
    public record Policy(Duration lateGrace, Duration earlyGrace, Duration missingGrace) {
        public Policy {
            for (var duration : new Duration[] {lateGrace, earlyGrace, missingGrace}) {
                Objects.requireNonNull(duration);
                if (duration.isNegative() || duration.compareTo(Duration.ofDays(1)) > 0)
                    throw new IllegalArgumentException("Invalid explicit timing policy");
            }
        }
    }
    public static AttendanceAssessment evaluate(Instant start, Instant end, long revision,
            Instant asOf, Optional<Instant> in, Optional<Instant> out, Policy policy) {
        Objects.requireNonNull(start); Objects.requireNonNull(end); Objects.requireNonNull(asOf);
        Objects.requireNonNull(in); Objects.requireNonNull(out); Objects.requireNonNull(policy);
        if (!start.isBefore(end) || revision < 0 || (out.isPresent() &&
                (in.isEmpty() || out.get().isBefore(in.get()))))
            throw new IllegalArgumentException("Invalid trusted attendance observation");
        var observedIn = in.filter(t -> !t.isAfter(asOf));
        var observedOut = out.filter(t -> !t.isAfter(asOf));
        var checkIn = observedIn.map(t -> t.isAfter(start.plus(policy.lateGrace()))
                ? CheckIn.LATE_CHECK_IN : CheckIn.ON_TIME).orElse(CheckIn.NOT_OBSERVED);
        CheckOut checkOut;
        if (observedOut.isPresent()) checkOut = observedOut.get().isBefore(end.minus(policy.earlyGrace()))
                ? CheckOut.EARLY_CHECK_OUT : CheckOut.ON_TIME;
        else if (asOf.isBefore(end)) checkOut = CheckOut.NOT_DUE;
        else if (observedIn.isEmpty()) checkOut = CheckOut.AWAITING_CHECK_OUT;
        else checkOut = asOf.isAfter(end.plus(policy.missingGrace()))
                ? CheckOut.MISSED_CHECK_OUT : CheckOut.AWAITING_CHECK_OUT;
        return new AttendanceAssessment(checkIn, checkOut, revision, asOf);
    }
    public record RecordedEvidence(Instant eventAt, Instant receivedAt) {
        public RecordedEvidence { Objects.requireNonNull(eventAt); Objects.requireNonNull(receivedAt); }
    }
    /** Missing predecessor custody is unresolved, never a penalty or no-show finding. */
    public static Optional<AttendanceAssessment> evaluateRecorded(Instant start, Instant end, long revision,
            java.time.Clock clock, Optional<RecordedEvidence> in, Optional<RecordedEvidence> out, Policy policy) {
        Objects.requireNonNull(clock); Objects.requireNonNull(in); Objects.requireNonNull(out);
        var asOf=clock.instant();
        var knownIn=in.filter(e -> !e.receivedAt().isAfter(asOf) && !e.eventAt().isAfter(asOf)).map(RecordedEvidence::eventAt);
        var knownOut=out.filter(e -> !e.receivedAt().isAfter(asOf) && !e.eventAt().isAfter(asOf)).map(RecordedEvidence::eventAt);
        if(knownOut.isPresent() && knownIn.isEmpty()) return Optional.empty();
        return Optional.of(evaluate(start,end,revision,asOf,knownIn,knownOut,policy));
    }
}
