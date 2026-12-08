CREATE TABLE "playlist_write_leases" (
	"playlist_id" uuid PRIMARY KEY NOT NULL,
	"holder" text NOT NULL,
	"operation" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "playlist_write_leases" ADD CONSTRAINT "playlist_write_leases_playlist_id_playlists_id_fk" FOREIGN KEY ("playlist_id") REFERENCES "public"."playlists"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
-- As in 0001, 0003, 0006 and 0007: Row Level Security on, and nothing for hosted Data API roles.
ALTER TABLE "playlist_write_leases" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON TABLE public.playlist_write_leases FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON TABLE public.playlist_write_leases FROM authenticated';
  END IF;
END $$;--> statement-breakpoint
-- Time limits for the role the app connects as (docs/STABILITY.md, "Database time limits"). Supabase's
-- transaction pooler ignores per-connection settings, so they are set on the role: every new
-- server connection of that role starts with them. A query that runs longer than 20 s, a wait for a
-- lock longer than 10 s, or a transaction left idle for 60 s is ended by the database, so a stuck
-- query fails clearly instead of holding a connection until the function's time limit.
-- scripts/deploy-setup.ts lifts them for its own session, so migrations are not cut off.
-- Where the role may not change its own settings, the migration carries on without them
-- (/api/health then reports statementTimeout "0").
DO $$
BEGIN
  EXECUTE format('ALTER ROLE %I SET statement_timeout = %L', current_user, '20s');
  EXECUTE format('ALTER ROLE %I SET lock_timeout = %L', current_user, '10s');
  EXECUTE format('ALTER ROLE %I SET idle_in_transaction_session_timeout = %L', current_user, '60s');
EXCEPTION WHEN OTHERS THEN
  -- insufficient_privilege, or a hosting guard on reserved roles: never block the deployment for it.
  RAISE NOTICE 'Database time limits not set: %', SQLSTATE;
END $$;
-- Reversal: DROP TABLE "playlist_write_leases"; and for the role the app connects as:
-- ALTER ROLE <role> RESET statement_timeout; ALTER ROLE <role> RESET lock_timeout;
-- ALTER ROLE <role> RESET idle_in_transaction_session_timeout;
