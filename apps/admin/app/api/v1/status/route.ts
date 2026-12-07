export const runtime = 'nodejs';
// Local frontend readiness only; this is not an Auth/session contract.
export function GET() {
  return Response.json({ code: 'INTEGRATION_NOT_CONNECTED' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
}