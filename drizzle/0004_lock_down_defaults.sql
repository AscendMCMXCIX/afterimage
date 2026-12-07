-- Defence in depth, continued (0001 covered tables). On Supabase, objects the app creates later in
-- public would otherwise get the platform's default grants for the Data API roles: sequences
-- (usage, select, update) and functions (execute). Revoke those defaults, and any existing grants
-- on functions, so a future migration can't expose anything through the REST or GraphQL layer.
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM %I', r);
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM %I', r);
      EXECUTE format('REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM %I', r);
    END IF;
  END LOOP;
END $$;
