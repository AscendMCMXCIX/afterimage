"use server";

import "server-only";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db, schema } from "../db";
import { requireUser } from "../auth/guards";
import { enforceRateLimit, LIMITS } from "../rate-limit";
import { emptyProfile, sanitiseProfile, type PreferenceProfile } from "@/curation/preferences/profile";
import { run, type ActionResult } from "./result";

/*
  The optional music profile (curation v2, docs/CURATION_ENGINE.md): only what the person sets here
  or tells AFTERIMAGE through "not for me". Never built from Spotify listening, playlists or library.
  The person can inspect, correct, switch off, reset and delete it; all of it is in the data export.
*/

async function save(userId: string, profile: PreferenceProfile) {
  await db()
    .insert(schema.userPreferences)
    .values({ userId, profile, updatedAt: new Date() })
    .onConflictDoUpdate({ target: schema.userPreferences.userId, set: { profile, updatedAt: new Date() } });
}

/** Saves a corrected profile. Everything is re-checked: unknown genres dropped, sizes capped. */
export async function saveMusicProfileAction(input: unknown): Promise<ActionResult<PreferenceProfile>> {
  return run("action.music_profile.save", async () => {
    const user = await requireUser();
    await enforceRateLimit(LIMITS.mutate, user.id);
    // Size guard before the field-by-field clean (a profile is small; this rejects junk early).
    const raw = z.unknown().parse(input);
    if (JSON.stringify(raw ?? null).length > 100_000) throw new z.ZodError([{ code: "custom", path: [], message: "That profile is too large.", input: raw }]);
    const profile = sanitiseProfile(raw);
    await save(user.id, profile);
    revalidatePath("/settings");
    return profile;
  });
}

/** Empties every entry but keeps the profile switched on or off as it was. */
export async function resetMusicProfileAction(): Promise<ActionResult<PreferenceProfile>> {
  return run("action.music_profile.reset", async () => {
    const user = await requireUser();
    await enforceRateLimit(LIMITS.mutate, user.id);
    const [row] = await db().select({ profile: schema.userPreferences.profile }).from(schema.userPreferences).where(eq(schema.userPreferences.userId, user.id)).limit(1);
    const profile = { ...emptyProfile(), enabled: row ? sanitiseProfile(row.profile).enabled : true };
    await save(user.id, profile);
    revalidatePath("/settings");
    return profile;
  });
}

/** Deletes the stored profile entirely. */
export async function deleteMusicProfileAction(): Promise<ActionResult<null>> {
  return run("action.music_profile.delete", async () => {
    const user = await requireUser();
    await enforceRateLimit(LIMITS.mutate, user.id);
    await db().delete(schema.userPreferences).where(eq(schema.userPreferences.userId, user.id));
    revalidatePath("/settings");
    return null;
  });
}
