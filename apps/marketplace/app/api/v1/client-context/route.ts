import {phase3Bff} from '../../../../server/auth/phase3-composition';
import {serviceBff} from '../../../../server/upstreams/runtime';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function GET(request:Request){
  try {const graph=phase3Bff();return graph.enabled?graph.context(request):serviceBff(request,['client-context']);}
  catch{return Response.json({code:'AUTH_UNAVAILABLE'},{status:503,headers:{'Cache-Control':'no-store'}});}
}
