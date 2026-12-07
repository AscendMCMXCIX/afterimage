import "server-only";
import { after } from "next/server";

/*
  Work that must not delay or break the answer (counting, measuring). Inside a request it runs
  through Next's after(), which keeps a serverless function alive until it is done instead of
  letting it be cut off once the response has gone; outside one (a test, a script) it simply
  starts. Failures are swallowed: this is bookkeeping, never part of the operation.
*/
export function inBackground(work: () => Promise<unknown>): void {
  // Promise.resolve().then(...) also catches a synchronous throw from `work` itself.
  const run = () => Promise.resolve().then(work).catch(() => undefined);
  try {
    after(run);
  } catch {
    void run();
  }
}
