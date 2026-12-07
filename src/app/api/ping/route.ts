import { BUILD_VERSION, VERSION_HEADER } from "@/lib/app-version";

/** Reachability probe for the browser's reconnect check: answers at once, touches nothing. It also names the live build. */
export function GET() {
  return new Response(null, { status: 204, headers: { "Cache-Control": "no-store", [VERSION_HEADER]: BUILD_VERSION } });
}
