/*
  Server errors that reach Next.js itself (a page, layout, route handler or server action that
  throws past its own handling) are recorded in app_errors, so a page that showed "This page
  couldn't load" leaves a trace the owner can see under Admin → Errors. Only the route's pattern
  (such as /playlists/[id]), its kind and the error's digest are kept with the redacted message:
  no address, query, cookie or body.
*/
export async function register(): Promise<void> {}

interface RequestErrorContext {
  routerKind: string;
  routePath: string;
  routeType: string;
  renderSource?: string;
  revalidateReason?: string;
}

export async function onRequestError(err: unknown, _request: unknown, context: RequestErrorContext): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  try {
    const { recordAppError } = await import("./server/audit");
    const { isConnectionError, poolState } = await import("./server/db");
    const digest = typeof (err as { digest?: unknown })?.digest === "string" ? String((err as { digest: string }).digest).slice(0, 40) : null;
    // For a lost connection, the pool's age and why it was started (read before recording, which
    // itself uses the pool) tell whether the query may have run on a pool since replaced.
    const pool = isConnectionError(err) ? poolState() : null;
    await recordAppError(`request.${context.routeType}`.slice(0, 60), err, { route: String(context.routePath).slice(0, 120), ...(context.renderSource ? { renderSource: context.renderSource } : {}), ...(digest ? { digest } : {}), ...(pool ?? {}) });
  } catch {
    // Recording is best effort: it must never add a second failure.
  }
}
