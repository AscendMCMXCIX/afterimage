import { describe, expect, it } from "vitest";
import { sessionModeUrl, tickCommand } from "../../scripts/deploy-setup";

describe("deploy setup", () => {
  it("moves Supabase's transaction pooler to its session pooler for migrations", () => {
    expect(sessionModeUrl("postgres://u:p@aws-0-ap-southeast-2.pooler.supabase.com:6543/postgres")).toBe("postgres://u:p@aws-0-ap-southeast-2.pooler.supabase.com:5432/postgres");
  });

  it("leaves other databases alone", () => {
    expect(sessionModeUrl("postgres://u:p@127.0.0.1:6543/db")).toBe("postgres://u:p@127.0.0.1:6543/db");
    expect(sessionModeUrl("not a url")).toBe("not a url");
  });

  it("builds a tick command that reads the secret from Vault, never inlines it", () => {
    const cmd = tickCommand("https://afterimage.example.app");
    expect(cmd).toContain("url := 'https://afterimage.example.app/api/cron/tick'");
    expect(cmd).toContain("vault.decrypted_secrets where name = 'afterimage_cron_secret'");
    expect(cmd).toContain("timeout_milliseconds := 60000");
  });

  it("refuses a non-https app URL and keeps only its origin", () => {
    expect(() => tickCommand("http://afterimage.example.app")).toThrow(/https/);
    expect(tickCommand("https://a.example.app/x'y?z")).toContain("url := 'https://a.example.app/api/cron/tick'");
  });
});
