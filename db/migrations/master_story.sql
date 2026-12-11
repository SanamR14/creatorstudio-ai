BEGIN;
CREATE TABLE IF NOT EXISTS master_stories (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id uuid NOT NULL REFERENCES users(id),
 config jsonb NOT NULL,
 story jsonb NOT NULL,
 revision integer NOT NULL DEFAULT 0,
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS master_stories_user_idx ON master_stories(user_id, updated_at DESC);
COMMIT;
