// Only the fields consumed from the original proposed synthetic fixture format.
// This type does not establish a live wire contract.
export type RecommendationWireItem = {
  rank: number;
  candidateId: string;
  assessment: {
    assessmentStatus: string;
    overallScore: number | null;
    factors: Record<string, { score: number | null; explanation: string }>;
    missingFields: string[];
    warnings: string[];
  };
};
