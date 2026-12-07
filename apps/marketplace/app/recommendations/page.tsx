import { RecommendationBrowser } from '../../components/recommendations';
import { mockRecommendations } from '../../lib/recommendations.mock';
export default function Recommendations() {
  return <><div className="page-head"><p className="eyebrow">Explainable discovery · Synthetic preview</p><h1>See the fit. Understand the gaps.</h1><p className="intro muted">Semantic ordering and suitability explain different things. Unknown information stays visible, and missing scores are never treated as zero.</p></div><div className="notice"><strong>NOT_VERIFIED — synthetic/mock freshness.</strong><p>Original development fixtures only. Their generatedAt timestamp does not verify source freshness. No authorised job summaries or live actions are available.</p></div><RecommendationBrowser items={mockRecommendations} /></>;
}
