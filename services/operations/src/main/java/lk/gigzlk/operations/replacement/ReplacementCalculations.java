package lk.gigzlk.operations.replacement;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.Comparator;
import java.util.List;
import java.util.Objects;
import java.util.UUID;

/** Deterministic policy-supplied filters; not ML ranking or assignment authority. */
public final class ReplacementCalculations {
    private ReplacementCalculations() {}
    public enum IncidentKind { LATE, NO_SHOW, EMERGENCY }
    /** Classify only already verified incident evidence, never infer NO_SHOW from a clock. */
    public static IncidentKind incidentKind(ReplacementAuthority.Incident verified) {
        return IncidentKind.valueOf(Objects.requireNonNull(verified).reason());
    }
    public record Point(double latitude, double longitude) {
        public Point {
            if (!Double.isFinite(latitude) || !Double.isFinite(longitude)
                    || Math.abs(latitude) > 90 || Math.abs(longitude) > 180)
                throw new IllegalArgumentException("Invalid location evidence");
        }
    }
    public record Candidate(UUID account, Point location, boolean eligible, boolean available,
                            boolean conflictFree) {
        public Candidate { Objects.requireNonNull(account); Objects.requireNonNull(location); }
    }
    public static double distanceKm(Point a, Point b) {
        Objects.requireNonNull(a); Objects.requireNonNull(b);
        double dLat = Math.toRadians(b.latitude() - a.latitude());
        double dLon = Math.toRadians(b.longitude() - a.longitude());
        double h = Math.pow(Math.sin(dLat / 2), 2) + Math.cos(Math.toRadians(a.latitude()))
                * Math.cos(Math.toRadians(b.latitude())) * Math.pow(Math.sin(dLon / 2), 2);
        return 6371.0088 * 2 * Math.asin(Math.sqrt(Math.min(1, Math.max(0, h))));
    }
    public static List<Candidate> withinRadius(Point incident, List<Candidate> candidates, double radiusKm) {
        Objects.requireNonNull(incident); Objects.requireNonNull(candidates);
        if (!Double.isFinite(radiusKm) || radiusKm < 0 || radiusKm > 20040 || candidates.size() > 1000)
            throw new IllegalArgumentException("Invalid bounded candidate request");
        if (candidates.stream().map(Candidate::account).distinct().count() != candidates.size())
            throw new IllegalArgumentException("Duplicate candidate evidence");
        return candidates.stream().filter(c -> c.eligible() && c.available() && c.conflictFree())
                .filter(c -> distanceKm(incident, c.location()) <= radiusKm)
                .sorted(Comparator.comparingDouble((Candidate c) -> distanceKm(incident, c.location()))
                        .thenComparing(c -> c.account().toString())).toList();
    }
    /** Explicit basis points and minor-unit cap; no financial movement is created. */
    public static long incentiveMinor(long baseMinor, int basisPoints, long capMinor) {
        if (baseMinor < 0 || basisPoints < 0 || basisPoints > 10000 || capMinor < 0)
            throw new IllegalArgumentException("Invalid incentive policy");
        return BigDecimal.valueOf(baseMinor).multiply(BigDecimal.valueOf(basisPoints))
                .divide(BigDecimal.valueOf(10000), 0, RoundingMode.HALF_UP)
                .min(BigDecimal.valueOf(capMinor)).longValueExact();
    }
}
