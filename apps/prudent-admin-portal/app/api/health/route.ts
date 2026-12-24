// Liveness of THIS portal's deployment (not of the API), for its own load balancer or platform.
export const dynamic = 'force-dynamic';

export function GET() {
  return Response.json({ status: 'ok', service: 'prudent-admin-portal', time: new Date().toISOString() });
}
