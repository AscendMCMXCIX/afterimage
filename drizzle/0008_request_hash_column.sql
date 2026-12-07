-- request_hash was added to 0007 before that migration was released. A database that applied an
-- earlier copy of 0007 lacks it; everywhere else this does nothing.
ALTER TABLE "idempotency_keys" ADD COLUMN IF NOT EXISTS "request_hash" text;
