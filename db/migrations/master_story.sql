BEGIN;
CREATE TABLE IF NOT EXISTS master_story_jobs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), owner uuid NOT NULL REFERENCES users(id),
 kind text NOT NULL CHECK(kind IN ('generate','regenerate')), payload jsonb NOT NULL,
 status text NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','running','completed','failed','cancelled')),
 checkpoint jsonb NOT NULL DEFAULT '{}', completed integer NOT NULL DEFAULT 0, total integer NOT NULL DEFAULT 0,
 result jsonb, error text, cancel_requested boolean NOT NULL DEFAULT false,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS master_story_jobs_owner_idx ON master_story_jobs(owner,created_at DESC);
COMMIT;
