import type { RecommendationWireItem } from './recommendation-wire';
export type Recommendation = {
  id: string; rank: number; status: string; score: number | null;
  factors: { name: string; score: number | null; explanation: string }[];
  missing: string[]; scheduleMismatch: boolean; locationMismatch: boolean;
};
export function mapRecommendation(item: RecommendationWireItem): Recommendation {
  return { id: item.candidateId, rank: item.rank, status: item.assessment.assessmentStatus,
    score: item.assessment.overallScore,
    factors: Object.entries(item.assessment.factors).map(([name, factor]) => ({ name, score: factor.score, explanation: factor.explanation })),
    missing: item.assessment.missingFields,
    scheduleMismatch: item.assessment.warnings.includes('AVAILABILITY_MISMATCH'),
    locationMismatch: item.assessment.warnings.includes('LOCATION_MISMATCH') };
}
export function filterRecommendations(items: Recommendation[], schedule: boolean, location: boolean) {
  return items.filter(item => !(schedule && item.scheduleMismatch) && !(location && item.locationMismatch));
}
export function scoreLabel(score: number | null) { return score === null ? 'Incomplete — no overall score' : `${score}/100`; }
