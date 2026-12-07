import { afterEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { proxy } from "@/proxy";

/*
  The proxy never verifies preview passes with the public development secret on a deployment
  (security review, finding 8): without SESSION_SECRET a deployment answers 503 instead.
*/

const saved = { ...process.env };
afterEach(() => {
  for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
  Object.assign(process.env, saved);
});

function setEnv(changes: Record<string, string | undefined>) {
  for (const [k, v] of Object.entries(changes)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
}

describe("proxy and the preview secret", () => {
  it("a deployment without SESSION_SECRET is closed, not gated with the development secret", async () => {
    setEnv({ PREVIEW_MODE: "private", SESSION_SECRET: undefined, VERCEL_ENV: "production", APP_URL: "https://afterimage.example" });
    const res = await proxy(new NextRequest("https://afterimage.example/create"));
    expect(res.status).toBe(503);
  });

  it("open paths (health, legal, the gate) still answer so the problem can be seen", async () => {
    setEnv({ PREVIEW_MODE: "private", SESSION_SECRET: undefined, VERCEL_ENV: "production", APP_URL: "https://afterimage.example" });
    const res = await proxy(new NextRequest("https://afterimage.example/api/health"));
    expect(res.status).not.toBe(503);
  });

  it("locally the development secret still works (redirect to the gate without a pass)", async () => {
    setEnv({ PREVIEW_MODE: "private", SESSION_SECRET: undefined, VERCEL_ENV: undefined, APP_URL: "http://127.0.0.1:3000" });
    const res = await proxy(new NextRequest("http://127.0.0.1:3000/create"));
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toContain("/preview");
  });
});
