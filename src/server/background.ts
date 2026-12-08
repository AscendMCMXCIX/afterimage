import "server-only";
import { after } from "next/server";
import { errorCode, log } from "./log";

/*
  Work that must not delay or break the answer (counting, measuring). Inside a request it runs
  through Next's after(), which keeps a serverless function alive until it is done instead of
  letting it be cut off once the response has gone; outside one (a test, a script) it simply
  starts. A failure never reaches the request: it is logged as a warning with the operation's name
  and the error's code or name only (never its message, which can quote data).
*/
export function inBackground(work: () => Promise<unknown>, operation: string): void {
  // Promise.resolve().then(...) also catches a synchronous throw from `work` itself.
  const run = () =>
    Promise.resolve()
      .then(work)
      .catch((err: unknown) => {
        try {
          log.warn("background work failed", { operation, error: errorCode(err) });
        } catch {
          // Logging is best effort here too.
        }
      });
  try {
    after(run);
  } catch {
    void run();
  }
}
