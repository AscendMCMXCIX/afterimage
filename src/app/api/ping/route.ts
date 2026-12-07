/** Reachability probe for the browser's reconnect check: answers at once, touches nothing. */
export function GET() {
  return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
}
