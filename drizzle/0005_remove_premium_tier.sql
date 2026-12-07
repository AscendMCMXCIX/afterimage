-- The premium tier ("Afterimage Pro") was abandoned on 7 Dec 2026: AFTERIMAGE is one free
-- platform with the same features for every member (docs/LIMITS.md).
--
-- 1. Carry any owner overrides of the old plan limits over to the new usage limits: the old
--    "free" limits become the "member" limits, the guest limits stay. The old Pro limits and
--    the advancedCuration switch have no successor. Runs only when no usage_limits row exists.
--    Overrides are stored as differences from defaults, and the member defaults are higher than
--    the old free ones, so a carried-over value can sit below the new default: the owner should
--    review Settings -> Usage limits after this runs. (Production held no plan_limits row.)
INSERT INTO "app_settings" ("key", "value", "updated_at", "updated_by")
SELECT 'usage_limits',
       jsonb_strip_nulls(jsonb_build_object('guest', "value"->'guest', 'member', "value"->'free') #- '{member,advancedCuration}' #- '{guest,advancedCuration}'),
       now(), "updated_by"
FROM "app_settings"
WHERE "key" = 'plan_limits'
  AND NOT EXISTS (SELECT 1 FROM "app_settings" WHERE "key" = 'usage_limits');--> statement-breakpoint
DELETE FROM "app_settings" WHERE "key" = 'plan_limits';--> statement-breakpoint
-- 2. Drop the table of Pro grants (complimentary or billing). Production held no rows when this
--    was written. No view, function or other table depends on it, so no CASCADE.
--
-- To reverse (the table as drizzle/0000_complete_blindfold.sql created it; RLS and privileges as
-- drizzle/0001_lock_down_data_api.sql and 0004_lock_down_defaults.sql set them):
--   CREATE TABLE "entitlement_grants" ("id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
--     "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE cascade, "plan" text DEFAULT 'pro' NOT NULL,
--     "source" text NOT NULL, "starts_at" timestamp with time zone DEFAULT now() NOT NULL,
--     "ends_at" timestamp with time zone, "revoked_at" timestamp with time zone,
--     "granted_by" uuid REFERENCES "users"("id") ON DELETE set null,
--     "revoked_by" uuid REFERENCES "users"("id") ON DELETE set null, "note" text,
--     "created_at" timestamp with time zone DEFAULT now() NOT NULL);
--   CREATE INDEX "entitlement_grants_user" ON "entitlement_grants" ("user_id");
--   ALTER TABLE "entitlement_grants" ENABLE ROW LEVEL SECURITY;
--   UPDATE "app_settings" SET "key" = 'plan_limits', "value" = jsonb_strip_nulls(jsonb_build_object('guest', "value"->'guest', 'free', "value"->'member')) WHERE "key" = 'usage_limits';
DROP TABLE IF EXISTS "entitlement_grants";
