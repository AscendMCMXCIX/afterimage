import "server-only";
import { and, eq, sql } from "drizzle-orm";
import type { AiBudget } from "@/curation/intent/ai";
import { db, schema } from "../db";

/*
  The AI daily spending limit, enforced in the database so every server instance shares it.
  A call first reserves its estimated cost atomically (refused if that would pass the limit), then
  settles to the actual cost. Amounts are millionths of a US dollar. Counts only, no request text.
*/

const micros = (usd: number) => Math.max(0, Math.ceil(usd * 1_000_000));
const today = () => new Date().toISOString().slice(0, 10);

export function dbAiBudget(limitUsd: number): AiBudget {
  const limit = micros(limitUsd);
  return {
    async tryReserve(estimatedUsd) {
      const e = micros(estimatedUsd);
      if (e > limit) return false;
      const day = today();
      await db().insert(schema.aiUsageDaily).values({ day, usdMicros: 0, calls: 0 }).onConflictDoNothing();
      const rows = await db()
        .update(schema.aiUsageDaily)
        .set({ usdMicros: sql`${schema.aiUsageDaily.usdMicros} + ${e}`, updatedAt: new Date() })
        .where(and(eq(schema.aiUsageDaily.day, day), sql`${schema.aiUsageDaily.usdMicros} + ${e} <= ${limit}`))
        .returning({ day: schema.aiUsageDaily.day });
      return rows.length === 1;
    },
    async settle(estimatedUsd, actualUsd) {
      const delta = micros(actualUsd) - micros(estimatedUsd);
      await db()
        .update(schema.aiUsageDaily)
        .set({ usdMicros: sql`greatest(0, ${schema.aiUsageDaily.usdMicros} + ${delta})`, calls: sql`${schema.aiUsageDaily.calls} + ${actualUsd > 0 ? 1 : 0}`, updatedAt: new Date() })
        .where(eq(schema.aiUsageDaily.day, today()));
    },
  };
}

export async function aiSpendToday(): Promise<{ usd: number; calls: number }> {
  const [row] = await db().select().from(schema.aiUsageDaily).where(eq(schema.aiUsageDaily.day, today())).limit(1);
  return { usd: (row?.usdMicros ?? 0) / 1_000_000, calls: row?.calls ?? 0 };
}
