package lk.gigzlk.operations.replacement;

import static org.junit.jupiter.api.Assertions.*;
import java.util.*;
import org.junit.jupiter.api.Test;

class ReplacementCalculationsTests {
    @Test void filtersAndTieBreaksWithoutAssigningWorkers() {
        var p = new ReplacementCalculations.Point(6.9,79.8);
        var a = new ReplacementCalculations.Candidate(new UUID(0,1),p,true,true,true);
        var b = new ReplacementCalculations.Candidate(new UUID(0,2),p,true,true,true);
        var denied = new ReplacementCalculations.Candidate(UUID.randomUUID(),p,true,true,false);
        assertEquals(List.of(a,b),ReplacementCalculations.withinRadius(p,List.of(b,denied,a),0));
        var far = new ReplacementCalculations.Point(-6.9,-100.2);
        assertTrue(ReplacementCalculations.distanceKm(p,far)>20000);
        assertThrows(IllegalArgumentException.class, () -> new ReplacementCalculations.Point(Double.NaN,0));
        assertThrows(IllegalArgumentException.class, () -> ReplacementCalculations.withinRadius(p,List.of(a,a),1));
    }
    @Test void distanceBoundaryAndIntegerIncentivesAreExplicit() {
        var p = new ReplacementCalculations.Point(0,0);
        var q = new ReplacementCalculations.Point(0,1);
        var c = new ReplacementCalculations.Candidate(UUID.randomUUID(),q,true,true,true);
        double d = ReplacementCalculations.distanceKm(p,q);
        assertEquals(1,ReplacementCalculations.withinRadius(p,List.of(c),d).size());
        assertTrue(ReplacementCalculations.withinRadius(p,List.of(c),Math.nextDown(d)).isEmpty());
        assertEquals(1,ReplacementCalculations.incentiveMinor(5,1000,100));
        assertEquals(10,ReplacementCalculations.incentiveMinor(Long.MAX_VALUE,10000,10));
        assertThrows(IllegalArgumentException.class, () -> ReplacementCalculations.incentiveMinor(10,10001,100));
    }
}
