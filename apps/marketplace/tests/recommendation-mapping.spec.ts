import { test, expect } from '@playwright/test';
import { filterRecommendations, mapRecommendation } from '../lib/recommendations';
test('unknown schedule and location remain visible under both mismatch filters', () => {
  const mapped = mapRecommendation({ rank: 4, candidateId: 'synthetic-unknown', assessment: { assessmentStatus: 'INCOMPLETE', overallScore: null, factors: { location: { score: null, explanation: 'Location not provided.' }, skills: { score: 0, explanation: 'No overlap.' } }, missingFields: ['worker.location_id'], warnings: [] } });
  expect(filterRecommendations([mapped], true, true)).toEqual([mapped]);
  expect(mapped.score).toBeNull();
  expect(mapped.factors[1].score).toBe(0);
});
