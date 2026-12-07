import fixture from '../../../ml-service/evaluation/frontend-mocks/jobs-results.json';
import { mapRecommendation } from './recommendations';
// Original fixture is read unchanged. No runtime network request or fallback.
export const mockRecommendations = fixture.items.map(mapRecommendation);
